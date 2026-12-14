"""Lossless JSON locations and static evidence for selective reading of a card."""

import base64
import hashlib
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path


MEDIA = re.compile(r"data:([\w.+-]+/[\w.+-]+);base64,([A-Za-z0-9+/]+={0,2})", re.I)
MARKER = re.compile(r"\[\[[^\[\]\r\n]{1,150}\]\]|<[\w:-]+(?:\s[^<>\n]{0,100})?\s*/?>")
RECORD = re.compile(r"^\s*([\w.-]+)\s*[:：]\s*(\{.*\})\s*$", re.M)
SCRIPT = re.compile(r"<script\b[^>]*>(.*?)</script\s*>", re.I | re.S)
CONTROL = re.compile(r'<([\w-]+)\b[^<>]*?\sid\s*=\s*(["\'])([^"\']+)\2', re.I)
CODE = re.compile(
    r"(?:^|\n)\s*(?:import\s|(?:export\s+)?(?:async\s+)?function\s|(?:const|let|var)\s+|\$\(\s*\(\s*\)\s*=>)"
)
SECTIONS = ("fields", "segments", "resources", "records", "links", "diagnostics")
READ_SIZE = 2000


def walk(value, path=""):
    if isinstance(value, dict):
        kind, children = "object", value.items()
    elif isinstance(value, list):
        kind, children = "array", enumerate(value)
    else:
        kind = (
            "null"
            if value is None
            else "boolean"
            if isinstance(value, bool)
            else "string"
            if isinstance(value, str)
            else "number"
        )
        children = ()
    yield path, kind, value
    for key, child in children:
        escaped = str(key).replace("~", "~0").replace("/", "~1")
        yield from walk(child, f"{path}/{escaped}")


def classify(path, prefix):
    if prefix and not (path == prefix or path.startswith(prefix + "/")):
        return "envelope"
    field = path[len(prefix) :].lstrip("/").split("/")
    if field[0] == "character_book":
        return "worldbook"
    if field[0] == "extensions":
        return "extension:" + field[1] if len(field) > 1 else "extensions"
    if field[0] in ("first_mes", "alternate_greetings", "group_only_greetings"):
        return "opening"
    if field[0] in (
        "description",
        "personality",
        "scenario",
        "system_prompt",
        "post_history_instructions",
        "mes_example",
    ):
        return "narrative"
    if field[0] in (
        "creator",
        "creator_notes",
        "tags",
        "name",
        "character_version",
        "assets",
        "nickname",
    ):
        return "metadata"
    return "unclassified" if field[0] else "document"


def source_index(document):
    result = {key: [] for key in SECTIONS}
    fields, segments, links = (result[key] for key in ("fields", "segments", "links"))
    assets, identities = {}, defaultdict(list)
    code, markers, openings, macros, controls = (
        [],
        [],
        [],
        defaultdict(list),
        defaultdict(list),
    )
    data = document.get("data", document)
    prefix = "/data" if "data" in document else ""
    extensions = data.get("extensions")
    rules = extensions.get("regex_scripts", []) if isinstance(extensions, dict) else []
    if not isinstance(rules, list):
        result["diagnostics"].append(
            {"path": prefix + "/extensions/regex_scripts", "issue": "expected-array"}
        )
        rules = []
    for index, rule in enumerate(rules):
        if not isinstance(rule, dict) or not isinstance(rule.get("findRegex"), str):
            result["diagnostics"].append(
                {
                    "path": f"{prefix}/extensions/regex_scripts/{index}",
                    "issue": "invalid-regex-entry",
                }
            )
    for path, kind, value in walk(document):
        entry = {"path": path, "type": kind, "category": classify(path, prefix)}
        fields.append(entry)
        if kind in ("array", "object", "string"):
            entry["size"] = len(value)
        if kind != "string" or not value:
            continue
        # Every character remains addressable, even when the language is unknown.
        if len(value) > READ_SIZE:
            entry["slice_size"] = READ_SIZE
        masks = []
        for m in MEDIA.finditer(value):
            try:
                raw = base64.b64decode(m[2], validate=True)
            except ValueError:
                result["diagnostics"].append(
                    {"path": path, "offset": m.start(), "issue": "invalid-base64"}
                )
                continue
            digest = hashlib.sha256(raw).hexdigest()
            resource = assets.setdefault(
                digest, {"sha256": digest, "bytes": len(raw), "sources": []}
            )
            key = re.search(
                r'([\w.-]+)["\']?\s*[:=]\s*["\']?$',
                value[max(0, m.start() - 100) : m.start()],
            )
            resource["sources"].append(
                {
                    "path": path,
                    "start": m.start(),
                    "end": m.end(),
                    "mime": m[1],
                    "label": key[1] if key else None,
                }
            )
            masks.append(m.span())
        if len(value) > READ_SIZE:
            # The text windows and resource spans together cover the original string.
            previous = 0
            for start, end in [*masks, (len(value), len(value))]:
                for offset in range(previous, start, READ_SIZE):
                    segments.append(
                        {
                            "path": path,
                            "kind": "text-window",
                            "start": offset,
                            "end": min(offset + READ_SIZE, start),
                        }
                    )
                previous = end
        # Preserve character offsets; keep blobs out of parser input and previews.
        scan = value
        if masks:
            parts, last = [], 0
            for start, end in masks:
                parts.extend((value[last:start], " " * (end - start)))
                last = end
            scan = "".join(parts) + value[last:]
        scripts = list(SCRIPT.finditer(scan))
        is_code = not scripts and (
            CODE.search(scan) or path.endswith("/content") and "/scripts/" in path
        )
        if scripts or is_code:
            for start, body in (
                [(m.start(1), m[1]) for m in scripts] if scripts else [(0, scan)]
            ):
                code.append({"path": path, "offset": start, "text": body})
        else:
            headings = []
            for m in re.finditer(
                r"(?m)^\s*(?:#{1,6}\s+([^\n]{1,120})|【([^】\n]{1,80})】)", scan
            ):
                headings.append(
                    {
                        "path": path,
                        "kind": "heading",
                        "name": (m[1] or m[2]).strip(),
                        "start": m.start(),
                    }
                )
            for i, head in enumerate(headings):
                segments.append(
                    {
                        **head,
                        "end": headings[i + 1]["start"]
                        if i + 1 < len(headings)
                        else len(value),
                    }
                )
            if len(value) > 250 and not headings:
                for m in re.finditer(r"[^\r\n](?:[^\r\n]|\r?\n(?!\s*\r?\n))*", scan):
                    segments.append(
                        {
                            "path": path,
                            "kind": "paragraph",
                            "start": m.start(),
                            "end": m.end(),
                        }
                    )
        if scripts or "<" in scan and not is_code:
            for m in CONTROL.finditer(scan):
                ref = {
                    "path": path,
                    "start": m.start(),
                    "end": m.end(),
                    "kind": "control",
                    "name": m[3],
                }
                controls[m[3]].append(ref)
                segments.append(ref)
        if path == prefix + "/first_mes" or re.fullmatch(
            re.escape(prefix) + r"/(?:alternate_greetings|group_only_greetings)/\d+",
            path,
        ):
            openings.append({"path": path, "text": value})
        if scripts or is_code or path.endswith("/findRegex"):
            continue
        for m in re.finditer(
            r"\{\{(get|set)_(chat|global|message)_variable::([^}:]+)(?:::.*?)?\}\}",
            scan,
        ):
            ref = {
                "path": path,
                "start": m.start(),
                "end": m.end(),
                "scope": m[2],
                "key": m[3],
                "operation": m[1],
            }
            macros[m[3]].append(ref)
            segments.append({**ref, "kind": "variable-macro", "name": m[3]})
        for m in MARKER.finditer(scan):
            markers.append(
                {"path": path, "start": m.start(), "end": m.end(), "text": m[0]}
            )
        for m in RECORD.finditer(scan):
            try:
                obj = json.loads(m[2])
            except ValueError:
                continue
            ref = {"path": path, "start": m.start(), "end": m.end(), "prefix": m[1]}
            scalars = {
                k: v
                for k, v in obj.items()
                if isinstance(v, (str, int)) and v and len(str(v)) <= 120
            }
            result["records"].append({**ref, "keys": list(obj), "scalars": scalars})
            for k, v in scalars.items():
                identities[(m[1], k, str(v))].append(ref)
    result["resources"] = list(assets.values())
    for (tag, key, value), refs in identities.items():
        if len(refs) > 1:
            links.append(
                {
                    "kind": "shared-record-value",
                    "prefix": tag,
                    "key": key,
                    "value": value,
                    "sources": refs,
                }
            )
    inputs = {
        "code": code,
        "markers": list(dict.fromkeys(m["text"] for m in markers)),
        "openings": openings,
        "rules": [r.get("findRegex") if isinstance(r, dict) else None for r in rules],
    }
    try:
        run = subprocess.run(
            ["node", str(Path(__file__).with_name("syntax_index.cjs"))],
            input=json.dumps(inputs),
            text=True,
            capture_output=True,
            timeout=90,
            check=True,
        )
        syntax = json.loads(run.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        syntax = {
            "items": [],
            "matches": [],
            "diagnostics": [
                {"issue": "syntax-analysis-unavailable", "detail": str(exc)}
            ],
        }
    result["diagnostics"].extend(syntax["diagnostics"])
    roots = defaultdict(list)
    for item in syntax["items"]:
        if item["kind"] == "schema-property":
            roots[item["name"]].append(item)
    for i, path, start, length in syntax.get("openings", []):
        links.append(
            {
                "kind": "opening-regex-match",
                "from": {"path": path, "start": start, "end": start + length},
                "enabled": not rules[i].get("disabled", False),
                "placement": rules[i].get("placement"),
                "to": f"{prefix}/extensions/regex_scripts/{i}/replaceString",
            }
        )
    for item in syntax["items"]:
        if item["kind"] in ("read-reference", "write-reference"):
            # Property names alone do not prove object identity or runtime reachability.
            targets = macros.get(item["name"], []) + roots.get(item["name"], [])
            for ref in targets:
                links.append(
                    {"kind": "state-reference-candidate", "from": item, "to": ref}
                )
            if not targets:
                continue
        segments.append(item)
        if item["kind"] == "event-handler":
            for ref in controls.get(item.get("control"), []):
                if ref["path"] == item["path"]:
                    links.append({"kind": "control-handler", "from": ref, "to": item})
        if item["kind"] == "record-reader":
            for rec in result["records"]:
                if item["name"].rstrip(":： ") == rec["prefix"]:
                    links.append(
                        {
                            "kind": "record-reader-candidate",
                            "from": rec["path"],
                            "offset": rec["start"],
                            "to": item,
                        }
                    )
    by_marker = defaultdict(list)
    for m in markers:
        by_marker[m["text"]].append(m)
    for index, token, groups in syntax["matches"]:
        for ref in by_marker[token]:
            links.append(
                {
                    "kind": "regex-on-isolated-token",
                    "from": ref,
                    "groups": groups,
                    "enabled": not rules[index].get("disabled", False),
                    "to": f"{prefix}/extensions/regex_scripts/{index}/replaceString",
                }
            )
        for capture in filter(None, groups):
            matches = [
                a["sha256"]
                for a in assets.values()
                if any(s["label"] == capture for s in a["sources"])
            ]
            if groups and token in by_marker:
                links.append(
                    {
                        "kind": "capture-resource-candidate",
                        "token": token,
                        "capture": capture,
                        "assets": matches,
                    }
                )
    return result
