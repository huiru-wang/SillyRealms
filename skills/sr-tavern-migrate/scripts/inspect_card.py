"""Index a native Tavern character card, or read a JSON Pointer from its data."""

import argparse
import base64
import hashlib
import json
import re
import struct
import zlib
from pathlib import Path


PNG = b"\x89PNG\r\n\x1a\n"
HTML = re.compile(r"<(?:!doctype\s+html|html|body|div|details|table|script|iframe|style)\b", re.I)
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


def png_cards(raw):
    offset = len(PNG)
    while offset < len(raw):
        size, tag = struct.unpack_from(">I4s", raw, offset)
        end = offset + 8 + size
        if end + 4 > len(raw):
            raise ValueError("PNG 数据块不完整")
        chunk = raw[offset + 8:end]
        offset = end + 4
        if tag == b"IEND":
            break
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
        yield key.decode(), json.loads(base64.b64decode(b"".join(payload.split()), validate=True))


def load(raw):
    if not raw.startswith(PNG):
        doc = json.loads(raw)
        return card_data(doc), {"envelope": "json", "spec_version": doc.get("spec_version")}
    cards = dict(png_cards(raw))
    if not cards:
        raise ValueError("PNG 未包含 chara 或 ccv3")
    key = "ccv3" if "ccv3" in cards else "chara"
    data = card_data(cards[key])
    return data, {
        "envelope": key,
        "embedded_versions": {k: doc.get("spec_version") for k, doc in cards.items()},
        "envelopes_agree_on_data": all(card_data(doc) == data for doc in cards.values()),
    }


def pointer(data, path):
    if path == "":
        return data
    if not path.startswith("/"):
        raise ValueError("JSON Pointer 必须为空或以 / 开头")
    for part in path[1:].split("/"):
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
            if not isinstance(operations, list) or not all(isinstance(op, dict) for op in operations):
                raise ValueError("补丁应为对象数组")
            patches.append([{"op": op.get("op"), "path": op.get("path")} for op in operations])
        except ValueError as exc:
            patches.append({"error": str(exc)})
    return {"source": path, "length": len(content), "html_hint": bool(HTML.search(content)),
            "patches": patches}


def inventory(data):
    entries = data.get("character_book", {}).get("entries", [])

    # Stable partition preserves the original indices and ordering within each group.
    def group(pair):
        entry = pair[1]
        if not entry.get("enabled", True):
            return 2
        return 0 if entry.get("constant", False) else 1

    lore = [summarize_entry(i, entry) for i, entry in sorted(enumerate(entries), key=group)]
    openings = []
    if "first_mes" in data:
        openings.append(summarize_opening("/first_mes", data["first_mes"]))
    for field in ("alternate_greetings", "group_only_greetings"):
        for i, content in enumerate(data.get(field, [])):
            openings.append(summarize_opening(f"/{field}/{i}", content))
    extensions = data.get("extensions", {})
    regex = []
    for i, rule in enumerate(extensions.get("regex_scripts", [])):
        record = {k: rule.get(k) for k in (
            "scriptName", "findRegex", "disabled", "placement", "markdownOnly",
            "promptOnly", "minDepth", "maxDepth", "runOnEdit", "substituteRegex")}
        record["source"] = f"/extensions/regex_scripts/{i}"
        record["html_hint"] = bool(HTML.search(rule.get("replaceString", "")))
        regex.append(record)
    helper = extensions.get("tavern_helper", {})
    scripts = []
    if isinstance(helper, dict):
        for i, script in enumerate(helper.get("scripts", [])):
            if isinstance(script, dict):
                scripts.append({"source": f"/extensions/tavern_helper/scripts/{i}",
                                "name": script.get("name"), "type": script.get("type"),
                                "enabled": script.get("enabled"), "fields": list(script)})
    prompt_fields = {
        "/" + key: len(data[key]) for key in (
            "description", "personality", "scenario", "system_prompt",
            "post_history_instructions", "mes_example")
        if isinstance(data.get(key), str) and data[key]
    }
    return {"name": data["name"], "card_version": data.get("character_version"),
            "nonempty_prompt_lengths": prompt_fields,
            "fields": list(data), "extension_keys": list(extensions),
            "worldbook": lore, "openings": openings, "message_regex": regex,
            "helper_entries": scripts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("card", type=Path)
    parser.add_argument("--read", action="append", metavar="POINTER",
                        help="read original data; repeat to return a JSON object keyed by pointer")
    args = parser.parse_args()
    try:
        raw = args.card.read_bytes()
        data, metadata = load(raw)
        if args.read is None:
            result = {"sha256": hashlib.sha256(raw).hexdigest(), **metadata, **inventory(data)}
        elif len(args.read) == 1:
            result = pointer(data, args.read[0])
        else:
            result = {path: pointer(data, path) for path in args.read}
        print(result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, IndexError, TypeError, struct.error, zlib.error) as exc:
        parser.exit(1, f"{args.card}: {exc}\n")


if __name__ == "__main__":
    main()
