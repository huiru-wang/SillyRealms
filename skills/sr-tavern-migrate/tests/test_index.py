import base64
import json
import importlib
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
card_io = importlib.import_module("inspect_card")
source_index = importlib.import_module("source_index").source_index


class IndexTest(unittest.TestCase):
    def test_text_windows_and_media_cover_unknown_long_field(self):
        payload = "🌱" * 2090 + "data:image/png;base64,YWJj" + "余" * 2080
        card = {
            "name": "样本",
            "description": "",
            "custom": payload,
            "extensions": {"regex_scripts": [None]},
        }
        index = source_index(card)
        windows = [r for r in index["segments"] if r["kind"] == "text-window"]
        self.assertTrue(all(r["end"] - r["start"] <= 2000 for r in windows))
        refs = sorted(
            windows + index["resources"][0]["sources"], key=lambda r: r["start"]
        )
        self.assertEqual("".join(payload[r["start"] : r["end"]] for r in refs), payload)
        self.assertTrue(
            any(r["issue"] == "invalid-regex-entry" for r in index["diagnostics"])
        )

    def test_distinct_envelopes_and_ranges(self):
        parts = []
        for key, name in [("ccv3", "新"), ("chara", "旧")]:
            doc = {
                "custom": None,
                "data": {"name": name, "first_mes": "🌲来信", "x/y": {"~": []}},
            }
            body = key.encode() + b"\0" + base64.b64encode(json.dumps(doc).encode())
            parts.append(
                struct.pack(">I", len(body))
                + b"tEXt"
                + body
                + struct.pack(">I", zlib.crc32(b"tEXt" + body))
            )
        raw = card_io.PNG + b"".join(parts) + bytes.fromhex("0000000049454e44ae426082")
        docs, selected = card_io.envelopes(raw)
        self.assertEqual(selected, "ccv3")
        self.assertEqual(card_io.pointer(docs["chara"], "/data/name"), "旧")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "card.png"
            path.write_bytes(raw)
            result = subprocess.check_output(
                [
                    sys.executable,
                    SCRIPTS / "inspect_card.py",
                    path,
                    "--envelope",
                    "chara",
                    "--document",
                    "--read",
                    "/data/first_mes",
                    "--range",
                    "0:2",
                ],
                text=True,
            )
            self.assertEqual(result, "🌲来\n")
        self.assertEqual(card_io.pointer(docs[selected], "/data/x~1y/~0"), [])

    def test_generic_sources_and_ordinary_greeting(self):
        uri = "data:image/png;base64,YWJj"
        script = "const KEY='quest_count'; function save(v){v[KEY]=1}"
        card = {
            "name": "Forest",
            "first_mes": "🌲来信",
            "description": "{{get_chat_variable::quest_count}}",
            "unknown": {"a/b": None, "~": [], "empty": "", "art": [uri, uri]},
            "extensions": {
                "regex_scripts": [
                    {"findRegex": "/^🌲来信$/u", "replaceString": "<div>信笺</div>"}
                ],
                "tavern_helper": {"scripts": [{"content": script}]},
            },
        }
        idx = source_index(card)
        self.assertEqual(
            {r["path"]: r["type"] for r in idx["fields"]}["/unknown/a~1b"], "null"
        )
        self.assertEqual(len(idx["resources"]), 1)
        self.assertEqual(len(idx["resources"][0]["sources"]), 2)
        self.assertTrue(
            any(
                r["kind"] == "opening-regex-match" and r["from"]["end"] == 3
                for r in idx["links"]
            )
        )
        self.assertTrue(
            any(
                r["kind"] == "state-reference-candidate"
                and r["to"].get("scope") == "chat"
                for r in idx["links"]
            )
        )
        for r in idx["segments"]:
            self.assertTrue(card_io.pointer(card, r["path"])[r["start"] : r["end"]])
