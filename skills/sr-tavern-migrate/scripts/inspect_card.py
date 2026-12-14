"""Index a native Tavern character card, or read a JSON Pointer from its data."""

import argparse
import base64
import hashlib
import json
import re
import struct
import tempfile
import zlib

from source_index import SECTIONS, source_index
from pathlib import Path


PNG = b"\x89PNG\r\n\x1a\n"
HTML = re.compile(
    r"<(?:!doctype\s+html|html|body|div|details|table|script|iframe|style)\b", re.I
)
REGEX_KEY = re.compile(r"/.+/[dgimsuvy]*", re.S)


def card_data(document):
    if not isinstance(document, dict):
        raise ValueError("角色卡应为 JSON 对象")
    data = document.get("data", document)
    if not isinstance(data, dict) or not isinstance(data.get("name"), str):
        raise ValueError("缺少角色卡 name")
    if not any(key in data for key in ("first_mes", "character_book", "description")):
        raise ValueError("未找到酒馆角色卡字段")
    return data


def png_chunks(raw):
    offset = len(PNG)
    while offset < len(raw):
        size, tag = struct.unpack_from(">I4s", raw, offset)
        end = offset + 8 + size
        if end + 4 > len(raw):
            raise ValueError("PNG 数据块不完整")
        chunk = raw[offset + 8 : end]
        offset = end + 4
        yield tag, chunk, end - size
        if tag == b"IEND":
            break


def png_cards(raw):
    for tag, chunk, _ in png_chunks(raw):
        if tag not in (b"tEXt", b"zTXt", b"iTXt"):
            continue
        key, _, payload = chunk.partition(b"\0")
        if key not in (b"ccv3", b"chara"):
            continue
        if tag == b"zTXt":
            if payload[:1] != b"\0":
                raise ValueError("无效 zTXt 压缩方式")
            payload = zlib.decompress(payload[1:])
        elif tag == b"iTXt":
            header = payload[:2]
            if header not in (b"\0\0", b"\1\0"):
                raise ValueError("无效 iTXt 压缩方式")
            _, _, payload = payload[2:].split(b"\0", 2)
            if header[0]:
                payload = zlib.decompress(payload)
        yield (
            key.decode(),
            json.loads(base64.b64decode(b"".join(payload.split()), validate=True)),
        )


def envelopes(raw):
    if not raw.startswith(PNG):
        return {"json": json.loads(raw)}, "json"
    docs = {}
    for key, doc in png_cards(raw):
        if key in docs:
            docs[f"{key}-{len(docs)}"] = docs[key]
        docs[key] = doc
    if not docs:
        raise ValueError("PNG 未包含 chara 或 ccv3")
    return docs, "ccv3" if "ccv3" in docs else "chara"


def load(raw):
    docs, key = envelopes(raw)
    data = card_data(docs[key])
    if key == "json":
        return data, {"envelope": key, "spec_version": docs[key].get("spec_version")}
    return data, {
        "envelope": key,
        "embedded_versions": {k: v.get("spec_version") for k, v in docs.items()},
        "envelopes_agree_on_data": all(card_data(v) == data for v in docs.values()),
    }


def pointer(data, path):
    if path == "":
        return data
    if not path.startswith("/"):
        raise ValueError("JSON Pointer 必须为空或以 / 开头")
    for part in path[1:].split("/"):
        if not isinstance(data, (dict, list)):
            raise ValueError("JSON Pointer 不能穿过标量")
        key = part.replace("~1", "/").replace("~0", "~")
        if isinstance(data, list):
            if not re.fullmatch(r"0|[1-9][0-9]*", key):
                raise ValueError(f"无效数组下标 {key}")
            data = data[int(key)]
        else:
            data = data[key]
    return data


def summarize_entry(index, entry):
    body = entry.get("content", "")
    keys = [*entry.get("keys", []), *entry.get("secondary_keys", [])]
    metadata = {k: v for k, v in entry.items() if k not in ("content", "extensions")}
    return {
        **metadata,
        "source": f"/character_book/entries/{index}",
        "regex_key_candidates": [k for k in keys if REGEX_KEY.fullmatch(k)],
        "syntax_candidates": [s for s in ("{{", "<%", "${") if s in body],
        "extensions": entry.get("extensions", {}),
    }


def summarize_opening(path, content):
    patches = []
    for block in re.findall(r"<JSONPatch>(.*?)</JSONPatch>", content, re.S | re.I):
        try:
            operations = json.loads(block)
            if not isinstance(operations, list) or not all(
                isinstance(op, dict) for op in operations
            ):
                raise ValueError("补丁应为对象数组")
            patches.append(
                [{"op": op.get("op"), "path": op.get("path")} for op in operations]
            )
        except ValueError as exc:
            patches.append({"error": str(exc)})
    return {
        "source": path,
        "length": len(content),
        "html_hint": bool(HTML.search(content)),
        "patches": patches,
    }


def inventory(data):
    entries = data.get("character_book", {}).get("entries", [])

    # Stable partition preserves the original indices and ordering within each group.
    def group(pair):
        entry = pair[1]
        if not entry.get("enabled", True):
            return 2
        return 0 if entry.get("constant", False) else 1

    lore = [
        summarize_entry(i, entry) for i, entry in sorted(enumerate(entries), key=group)
    ]
    openings = []
    if "first_mes" in data:
        openings.append(summarize_opening("/first_mes", data["first_mes"]))
    for field in ("alternate_greetings", "group_only_greetings"):
        for i, content in enumerate(data.get(field, [])):
            openings.append(summarize_opening(f"/{field}/{i}", content))
    extensions = data.get("extensions", {})
    regex = []
    for i, rule in enumerate(extensions.get("regex_scripts", [])):
        record = {
            k: rule.get(k)
            for k in (
                "scriptName",
                "findRegex",
                "disabled",
                "placement",
                "markdownOnly",
                "promptOnly",
                "minDepth",
                "maxDepth",
                "runOnEdit",
                "substituteRegex",
            )
        }
        record["source"] = f"/extensions/regex_scripts/{i}"
        record["html_hint"] = bool(HTML.search(rule.get("replaceString", "")))
        regex.append(record)
    helper = extensions.get("tavern_helper", {})
    scripts = []
    if isinstance(helper, dict):
        for i, script in enumerate(helper.get("scripts", [])):
            if isinstance(script, dict):
                scripts.append(
                    {
                        "source": f"/extensions/tavern_helper/scripts/{i}",
                        "name": script.get("name"),
                        "type": script.get("type"),
                        "enabled": script.get("enabled"),
                        "fields": list(script),
                    }
                )
    prompt_fields = {
        "/" + key: len(data[key])
        for key in (
            "description",
            "personality",
            "scenario",
            "system_prompt",
            "post_history_instructions",
            "mes_example",
        )
        if isinstance(data.get(key), str) and data[key]
    }
    return {
        "name": data["name"],
        "card_version": data.get("character_version"),
        "nonempty_prompt_lengths": prompt_fields,
        "fields": list(data),
        "extension_keys": list(extensions),
        "worldbook": lore,
        "openings": openings,
        "message_regex": regex,
        "helper_entries": scripts,
    }


def build_manifest(raw, docs, key, dest):
    by_digest, containers = {}, {}
    data = card_data(docs[key])
    if dest:
        dest.mkdir(parents=True, exist_ok=True)
    for name in dict.fromkeys([key, *docs]):
        original = docs[name]
        digest = hashlib.sha256(
            json.dumps(original, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest()
        if digest not in by_digest:
            index = source_index(original)
            by_digest[digest] = (name, {k: len(v) for k, v in index.items()})
            if dest:
                for section, rows in index.items():
                    with tempfile.NamedTemporaryFile(
                        mode="w", dir=dest, encoding="utf-8", delete=False
                    ) as stream:
                        for row in rows:
                            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
                    Path(stream.name).replace(dest / f"{digest}.{section}.jsonl")
        owner, counts = by_digest[digest]
        containers[name] = {
            "index": owner,
            "prefix": digest,
            "counts": counts,
            "spec_version": original.get("spec_version"),
        }
    result = {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "envelope": key,
        "containers": containers,
        "embedded_versions": {k: v.get("spec_version") for k, v in docs.items()},
        "envelopes_agree_on_data": all(card_data(v) == data for v in docs.values()),
        "name": data["name"],
    }
    if raw.startswith(PNG):
        result["png_chunks"] = [
            {"type": tag.decode("ascii"), "offset": offset, "bytes": len(chunk)}
            for tag, chunk, offset in png_chunks(raw)
        ]
    if dest:
        with tempfile.NamedTemporaryFile(
            mode="w", dir=dest, encoding="utf-8", delete=False
        ) as stream:
            stream.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        Path(stream.name).replace(dest / "manifest.json")
    else:
        result.update(inventory(data))
        if key == "json":
            result["spec_version"] = docs[key].get("spec_version")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("card", type=Path)
    parser.add_argument(
        "--read",
        action="append",
        metavar="POINTER",
        help="read original data; repeat to return a JSON object keyed by pointer",
    )
    parser.add_argument(
        "--envelope", help="select original container (ccv3, chara or json)"
    )
    parser.add_argument(
        "--document", action="store_true", help="resolve --read from the envelope root"
    )
    parser.add_argument(
        "--range", metavar="START:END", help="Unicode character slice, end exclusive"
    )
    parser.add_argument("--section", choices=SECTIONS, help="print an index section")
    parser.add_argument("--search", help="filter section rows by literal text")
    parser.add_argument(
        "--export-index",
        type=Path,
        help="write manifests and all index sections as JSONL",
    )
    args = parser.parse_args()
    try:
        raw = args.card.read_bytes()
        docs, preferred = envelopes(raw)
        key = args.envelope or preferred
        doc = docs[key]
        data = card_data(doc)
        if args.read is not None:
            if args.section or args.export_index or args.search:
                raise ValueError("读取与索引查询请分别使用")
            values = {p: pointer(doc if args.document else data, p) for p in args.read}
            if args.range:
                bounds = re.fullmatch(r"(\d+):(\d+)", args.range)
                if not bounds or len(args.read) != 1:
                    raise ValueError("范围读取要求一个字符串路径及 START:END")
                start, end = map(int, bounds.groups())
                value = values[args.read[0]]
                if not isinstance(value, str) or not 0 <= start <= end <= len(value):
                    raise ValueError("字符范围无效")
                values[args.read[0]] = value[start:end]
            result = values[args.read[0]] if len(args.read) == 1 else values
        else:
            if args.section and args.export_index:
                raise ValueError("选择单一视图或完整导出")
            if args.range or args.document or args.search and not args.section:
                raise ValueError("检查 --range、--document 或 --search 的搭配")
            if args.section:
                rows = source_index(doc)[args.section]
                result = [
                    r
                    for r in rows
                    if not args.search
                    or args.search in json.dumps(r, ensure_ascii=False)
                ]
            else:
                result = build_manifest(raw, docs, key, args.export_index)
        print(
            result
            if isinstance(result, str)
            else json.dumps(result, ensure_ascii=False, indent=2)
        )
    except (
        OSError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        struct.error,
        zlib.error,
    ) as exc:
        parser.exit(1, f"{args.card}: {exc}\n")


if __name__ == "__main__":
    main()
