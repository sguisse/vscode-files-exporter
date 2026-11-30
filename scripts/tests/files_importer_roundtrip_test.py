#!/usr/bin/env python3
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
SCRIPTS_DIR = os.path.abspath(os.path.join(CURRENT_DIR, ".."))
EXPORTER_SCRIPT = os.path.join(SCRIPTS_DIR, "files-exporter.py")
IMPORTER_SCRIPT = os.path.join(SCRIPTS_DIR, "files-importer.py")


def _load_importer_module():
    spec = importlib.util.spec_from_file_location("files_importer", IMPORTER_SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestImporterRoundtripAndHardening(unittest.TestCase):
    """Regression tests for BATCH-06A/B: realpath deduplication, XML entity escaping,
    stdlib ElementTree/tomllib archive parsing, and single-pass reverse anonymization.
    """

    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="vfe-roundtrip-")
        self.src_dir = os.path.join(self.tmp_dir, "R&D")
        self.export_dir = os.path.join(self.tmp_dir, "out")
        self.extract_dir = os.path.join(self.tmp_dir, "extracted")
        os.makedirs(self.src_dir, exist_ok=True)
        os.makedirs(self.export_dir, exist_ok=True)
        os.makedirs(self.extract_dir, exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_xml_special_chars_and_overlapping_src_deduplication(self):
        """Exporting overlapping --src with '&' in path/filename deduplicates and parses cleanly via ElementTree."""
        target_file = os.path.join(self.src_dir, "a&b.py")
        original = "x = 'a < b & c > d'\n"
        with open(target_file, "w", encoding="utf-8") as f:
            f.write(original)

        exp = subprocess.run(
            [
                sys.executable,
                EXPORTER_SCRIPT,
                "--src",
                self.src_dir,
                target_file,
                "--dest",
                self.export_dir,
                "--format",
                "xml",
                "--no-timestamp",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(exp.returncode, 0, exp.stderr)

        xml_file = os.path.join(self.export_dir, "export_01.xml")
        root = ET.parse(xml_file).getroot()
        file_nodes = root.findall(".//file")
        self.assertEqual(len(file_nodes), 1, "Overlapping --src must not serialize duplicate <file> entries")

        report_path = os.path.join(self.export_dir, "export-report.json")
        imp = subprocess.run(
            [
                sys.executable,
                IMPORTER_SCRIPT,
                "--mode",
                "extract",
                "--report",
                report_path,
                "--target-dir",
                self.extract_dir,
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(imp.returncode, 0, imp.stderr)
        extracted_file = os.path.join(self.extract_dir, "a&b.py")
        self.assertTrue(os.path.exists(extracted_file))
        with open(extracted_file, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), original)

    def test_single_pass_reverse_anonymization_no_cascading_corruption(self):
        """Single-pass reverse anonymization must not corrupt values containing other token strings."""
        mod = _load_importer_module()
        mappings = {
            "__TOK_0001__": "secret_containing___TOK_0002___literal",
            "__TOK_0002__": "OTHER_SECRET",
        }
        restored = mod.reverse_anonymize_content("first=__TOK_0001__ second=__TOK_0002__", mappings)
        self.assertEqual(restored, "first=secret_containing___TOK_0002___literal second=OTHER_SECRET")


class TestCompressRoundtrip(unittest.TestCase):
    """Covers --compress: per-part DEFLATE+base64 with a per-entry flag, restored by the importer before reverse-anonymization."""

    REPETITIVE = "def add(a, b):\n    return a + b\n" * 300

    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="vfe-compress-")
        self.src_dir = os.path.join(self.tmp_dir, "src")
        os.makedirs(self.src_dir, exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def _write_source(self, name, content):
        with open(os.path.join(self.src_dir, name), "w", encoding="utf-8") as f:
            f.write(content)

    def _export(self, dest, fmt, *extra):
        res = subprocess.run(
            [sys.executable, EXPORTER_SCRIPT, "--src", self.src_dir, "--dest", dest, "--format", fmt, "--no-timestamp", *extra],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        return os.path.join(dest, "export-report.json")

    def _extract(self, report_path, target, *extra):
        return subprocess.run(
            [sys.executable, IMPORTER_SCRIPT, "--mode", "extract", "--report", report_path, "--target-dir", target, *extra],
            capture_output=True,
            text=True,
        )

    def _json_entries(self, dest):
        with open(os.path.join(dest, "export_01.json"), "r", encoding="utf-8") as f:
            return json.load(f)["files"]

    def _read(self, path):
        with open(path, "r", encoding="utf-8") as f:
            return f.read()

    def test_compressed_content_roundtrips_in_every_importable_format(self):
        """--compress shrinks content and files-importer.py restores the exact original for json, yaml, xml and toml."""
        self._write_source("calc.py", self.REPETITIVE)
        for fmt in ("json", "yaml", "xml", "toml"):
            with self.subTest(fmt=fmt):
                dest = os.path.join(self.tmp_dir, fmt, "out")
                target = os.path.join(self.tmp_dir, fmt, "extracted")
                report_path = self._export(dest, fmt, "--compress")
                res = self._extract(report_path, target)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual(self._read(os.path.join(target, "calc.py")), self.REPETITIVE)

    def test_entry_flag_and_report_record_compression(self):
        """Compressed entries are flagged, their payload differs from the source, and the report stores the counters."""
        self._write_source("calc.py", self.REPETITIVE)
        dest = os.path.join(self.tmp_dir, "out")
        report_path = self._export(dest, "json", "--compress")

        entry = self._json_entries(dest)[0]
        self.assertTrue(entry["compressed"])
        self.assertNotEqual(entry["content"], self.REPETITIVE)

        with open(report_path, "r", encoding="utf-8") as f:
            report = json.load(f)
        self.assertTrue(report["configuration"]["compression"]["enabled"])
        self.assertGreaterEqual(report["results"]["summary"]["total_compressed_parts"], 1)
        self.assertGreater(report["results"]["summary"]["total_compression_saved_bytes"], 0)

    def test_compression_is_disabled_by_default(self):
        """Without --compress content is written verbatim with compressed=false."""
        self._write_source("calc.py", self.REPETITIVE)
        dest = os.path.join(self.tmp_dir, "out")
        report_path = self._export(dest, "json")

        entry = self._json_entries(dest)[0]
        self.assertFalse(entry["compressed"])
        self.assertEqual(entry["content"], self.REPETITIVE)
        with open(report_path, "r", encoding="utf-8") as f:
            self.assertFalse(json.load(f)["configuration"]["compression"]["enabled"])

    def test_content_that_does_not_shrink_stays_uncompressed(self):
        """Parts whose base64 payload would be no smaller than the text are kept as plain text."""
        self._write_source("tiny.py", "x = 1\n")
        dest = os.path.join(self.tmp_dir, "out")
        self._export(dest, "json", "--compress")

        entry = self._json_entries(dest)[0]
        self.assertFalse(entry["compressed"])
        self.assertEqual(entry["content"], "x = 1\n")

    def test_reverse_anonymization_runs_after_decompression(self):
        """Compression is the last transform, so the importer must decompress before restoring anonymized tokens."""
        content = "token = 'SECRET_ABC123'\n" + "filler = 1\n" * 300
        self._write_source("config.py", content)
        rules = json.dumps([{"pattern": "SECRET_[A-Z0-9]+", "replacement": "TOK", "extensions": ""}])
        dest = os.path.join(self.tmp_dir, "out")
        target = os.path.join(self.tmp_dir, "extracted")
        report_path = self._export(dest, "json", "--compress", "--anonymize-rules", rules)

        entry = self._json_entries(dest)[0]
        self.assertTrue(entry["compressed"])
        self.assertTrue(entry["anonymized"])

        res = self._extract(report_path, target, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read(os.path.join(target, "config.py")), content)

    def test_split_parts_are_compressed_individually_and_reassembled(self):
        """Each split part is compressed on its own and the importer reassembles the original text in order."""
        content = "value = 1\n" * 400
        self._write_source("data.py", content)
        dest = os.path.join(self.tmp_dir, "out")
        target = os.path.join(self.tmp_dir, "extracted")
        report_path = self._export(dest, "json", "--compress", "--split-file-max-lines", "100")

        parts = [e for e in self._json_entries(dest) if e["filename"] == "data"]
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(p["compressed"] for p in parts))

        res = self._extract(report_path, target)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read(os.path.join(target, "data.py")), content)

    def test_corrupt_compressed_payload_fails_extraction(self):
        """A compressed part that cannot be inflated aborts extraction instead of writing base64 into the restored file."""
        self._write_source("calc.py", self.REPETITIVE)
        dest = os.path.join(self.tmp_dir, "out")
        target = os.path.join(self.tmp_dir, "extracted")
        report_path = self._export(dest, "json", "--compress")

        export_path = os.path.join(dest, "export_01.json")
        with open(export_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        data["files"][0]["content"] = "AAAA"
        with open(export_path, "w", encoding="utf-8") as f:
            json.dump(data, f)

        res = self._extract(report_path, target)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("Cannot decompress", res.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
