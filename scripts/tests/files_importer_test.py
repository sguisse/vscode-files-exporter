#!/usr/bin/env python3
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

# ─── Dynamic Script Locator ───────────────────────────────────────────────────
current_dir = os.path.dirname(os.path.abspath(__file__))
IMPORTER_SCRIPT = None
EXPORTER_SCRIPT = None

curr = current_dir
while curr and curr != os.path.dirname(curr):
    cand_imp = os.path.join(curr, "files-importer.py")
    cand_exp = os.path.join(curr, "files-exporter.py")
    if os.path.exists(cand_imp) and not IMPORTER_SCRIPT:
        IMPORTER_SCRIPT = cand_imp
    if os.path.exists(cand_exp) and not EXPORTER_SCRIPT:
        EXPORTER_SCRIPT = cand_exp
    if IMPORTER_SCRIPT and EXPORTER_SCRIPT:
        break
    curr = os.path.dirname(curr)

if not IMPORTER_SCRIPT:
    print("🚨 CRITICAL: Cannot locate 'files-importer.py' in the directory tree.", file=sys.stderr)
    sys.exit(1)


class TestFilesImporter(unittest.TestCase):
    def setUp(self):
        keep_workspace = os.environ.get("KEEP_TEST_WORKSPACE") == "1"
        if keep_workspace:
            workspace_root = os.environ.get(
                "TEST_WORKSPACE_DIR", os.path.join(os.path.dirname(__file__), "tests_workspace")
            )
            self.test_dir = os.path.join(workspace_root, self._testMethodName)
            if os.path.exists(self.test_dir):
                shutil.rmtree(self.test_dir)
            os.makedirs(self.test_dir)
        else:
            self.test_dir = tempfile.mkdtemp()

        self.archive_dir = os.path.join(self.test_dir, "archives")
        self.target_dir = os.path.join(self.test_dir, "target_ws")
        os.makedirs(self.archive_dir, exist_ok=True)
        os.makedirs(self.target_dir, exist_ok=True)

    def tearDown(self):
        if os.environ.get("KEEP_TEST_WORKSPACE") != "1":
            shutil.rmtree(self.test_dir, ignore_errors=True)

    def _run_importer(self, *args):
        cmd = [sys.executable, IMPORTER_SCRIPT] + list(args)
        return subprocess.run(cmd, capture_output=True, text=True)

    def _write_report(self, export_files, source_dirs=None, workspace_folder_name="", extra_config=None, extra_results=None):
        report_path = os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-report.json")
        cfg = {
            "source_dirs": source_dirs or ["/orig/my-workspace/src"],
            "workspace_folder_name": workspace_folder_name,
        }
        if extra_config:
            cfg.update(extra_config)
        res = {
            "generated_files": {
                "exports": export_files,
            }
        }
        if extra_results:
            res.update(extra_results)
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump({"timestamp": "2026-11-29_08-00-00", "configuration": cfg, "results": res}, f, indent=2)
        return report_path

    # ─── 500-505: CORE FORMAT EXTRACTION TESTS ────────────────────────────────

    def test_500_extract_json_archive_basic(self):
        """Extract standard JSON archive preserving nested folder structure."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({
                "files": [
                    {"filename": "app", "extension": "ts", "path": "/orig/my-workspace/src/core", "content": "export const x = 1;\n"},
                    {"filename": "README", "extension": "md", "path": "/orig/my-workspace", "content": "# Hello\n"},
                ]
            }, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 2)
        self.assertEqual(
            open(os.path.join(self.target_dir, "src", "core", "app.ts"), encoding="utf-8").read(),
            "export const x = 1;\n",
        )
        self.assertEqual(
            open(os.path.join(self.target_dir, "README.md"), encoding="utf-8").read(),
            "# Hello\n",
        )

    def test_501_extract_xml_archive_with_cdata_unescaping(self):
        """Extract XML archive and properly unescape ]]]]><![CDATA[> back to ]]>."""
        archive = os.path.join(self.archive_dir, "export_01.xml")
        xml_body = (
            '<?xml version="1.0" encoding="UTF-8"?>\n<export>\n  <files>\n'
            '    <file>\n'
            '      <filename>config</filename>\n'
            '      <extension>xml</extension>\n'
            '      <path>/orig/my-workspace/conf</path>\n'
            '      <anonymized>false</anonymized>\n'
            '      <content><![CDATA[<tag><![CDATA[val]]]]><![CDATA[></tag>]]></content>\n'
            '    </file>\n'
            '  </files>\n</export>\n'
        )
        with open(archive, "w", encoding="utf-8") as f:
            f.write(xml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "conf", "config.xml")
        self.assertEqual(open(out_file, encoding="utf-8").read(), "<tag><![CDATA[val]]></tag>")

    def test_502_extract_yaml_archive_basic(self):
        """Extract YAML archive with multiline indented content."""
        archive = os.path.join(self.archive_dir, "export_01.yaml")
        yaml_body = (
            'files:\n'
            '  - filename: "service"\n'
            '    extension: "py"\n'
            '    path: "/orig/my-workspace/api"\n'
            '    anonymized: false\n'
            '    content: |-\n'
            '      def run():\n'
            '          return True\n\n'
        )
        with open(archive, "w", encoding="utf-8") as f:
            f.write(yaml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "api", "service.py")
        self.assertEqual(open(out_file, encoding="utf-8").read(), "def run():\n    return True")

    def test_503_extract_toml_archive_basic(self):
        """Extract TOML archive with escaped newlines."""
        archive = os.path.join(self.archive_dir, "export_01.toml")
        toml_body = (
            '[[files]]\n'
            'filename = "Makefile"\n'
            'extension = ""\n'
            'path = "/orig/my-workspace"\n'
            'anonymized = false\n'
            'content = "all:\\n\\techo ok"\n\n'
        )
        with open(archive, "w", encoding="utf-8") as f:
            f.write(toml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "Makefile")
        self.assertEqual(open(out_file, encoding="utf-8").read(), "all:\n\techo ok")

    def test_504_workspace_path_adaptation_and_source_dir_fallback(self):
        """Adapt paths using workspace_folder_name and fallback to source_dirs when workspace name is absent."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({
                "files": [
                    {"filename": "util", "extension": "js", "path": "/other/base/sub/deep", "content": "ok"}
                ]
            }, f)
        report = self._write_report([archive], source_dirs=["/other/base"], workspace_folder_name="")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "sub", "deep", "util.js")))

    def test_505_reverse_anonymization_during_extract(self):
        """Restore original secrets using -anonymization-map.json when --reverse-anonymize is set."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({
                "files": [
                    {"filename": "env", "extension": "properties", "path": "/orig/my-workspace", "anonymized": True, "content": "KEY=__AWS_0001__\n"},
                    {"filename": "plain", "extension": "txt", "path": "/orig/my-workspace", "anonymized": False, "content": "KEY=__AWS_0001__\n"},
                ]
            }, f)
        map_path = os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-anonymization-map.json")
        with open(map_path, "w", encoding="utf-8") as f:
            json.dump({"mappings": {"__AWS_0001__": "AKIA1234567890ABCDEF"}}, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(open(os.path.join(self.target_dir, "env.properties"), encoding="utf-8").read(), "KEY=AKIA1234567890ABCDEF\n")
        # Non-anonymized file must remain untouched (optimized reverse process)
        self.assertEqual(open(os.path.join(self.target_dir, "plain.txt"), encoding="utf-8").read(), "KEY=__AWS_0001__\n")

    # ─── 506-509: STATUS, LIST-TARGETS, REMOVE & ERROR HANDLING ──────────────

    def test_506_status_and_correspondence_80_percent_threshold(self):
        """Verify status mode computes correspondence % and >= 80% active threshold."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        files = [
            {"filename": f"f{i}", "extension": "txt", "path": "/orig/my-workspace/pkg", "content": f"v{i}"}
            for i in range(5)
        ]
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({"files": files}, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        # 0/5 -> 0%, inactive
        res0 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p0 = json.loads(res0.stdout)
        self.assertEqual(p0["correspondence_percent"], 0)
        self.assertFalse(p0["is_active"])

        # Extract all 5 -> 100%, active
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        res100 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p100 = json.loads(res100.stdout)
        self.assertEqual(p100["correspondence_percent"], 100)
        self.assertTrue(p100["is_active"])

        # Remove 1 file -> 4/5 = 80%, still active
        os.remove(os.path.join(self.target_dir, "pkg", "f0.txt"))
        res80 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p80 = json.loads(res80.stdout)
        self.assertEqual(p80["correspondence_percent"], 80)
        self.assertTrue(p80["is_active"])

        # Remove 1 more -> 3/5 = 60%, inactive
        os.remove(os.path.join(self.target_dir, "pkg", "f1.txt"))
        res60 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p60 = json.loads(res60.stdout)
        self.assertEqual(p60["correspondence_percent"], 60)
        self.assertFalse(p60["is_active"])

    def test_507_remove_files_and_cleanup_empty_dirs(self):
        """Verify remove mode deletes config files and prunes empty directories up to target root."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({
                "files": [
                    {"filename": "a", "extension": "py", "path": "/orig/my-workspace/nested/deep", "content": "x=1"}
                ]
            }, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "nested", "deep", "a.py")))

        res = self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["removed_count"], 1)
        self.assertEqual(payload["removed_dirs"], 2)
        self.assertFalse(os.path.exists(os.path.join(self.target_dir, "nested")))
        self.assertTrue(os.path.exists(self.target_dir))

    def test_508_list_targets_mode(self):
        """Verify list-targets returns deterministic sorted target file paths without writing to disk."""
        archive = os.path.join(self.archive_dir, "export_01.json")
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({
                "files": [
                    {"filename": "z", "extension": "txt", "path": "/orig/my-workspace/b", "content": "z"},
                    {"filename": "a", "extension": "txt", "path": "/orig/my-workspace/a", "content": "a"},
                ]
            }, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "list-targets", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["total_files"], 2)
        self.assertEqual(len(os.listdir(self.target_dir)), 0)

    def test_509_missing_report_returns_exit_code_2(self):
        """Verify missing report file aborts cleanly with exit code 2."""
        res = self._run_importer("--mode", "extract", "--report", "/non/existent/report.json", "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)
        self.assertIn("Report file not found", res.stderr)

    # ─── 510-514: 5 SMART TESTS ON MULTI-CHUNK SPLIT FILE REASSEMBLY ─────────

    def test_510_smart_split_file_across_3_json_export_chunks(self):
        """Smart Split #1: Reassemble a single file split into 3 parts across 3 separate JSON export files (1, 2, 3)."""
        part1 = os.path.join(self.archive_dir, "export_01.json")
        part2 = os.path.join(self.archive_dir, "export_02.json")
        part3 = os.path.join(self.archive_dir, "export_03.json")

        with open(part1, "w", encoding="utf-8") as f:
            json.dump({"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 1, "total_parts": 3, "content": "// PART 1\npublic class BigService {\n"}]}, f)
        with open(part2, "w", encoding="utf-8") as f:
            json.dump({"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 2, "total_parts": 3, "content": "    // PART 2\n    public void run() {}\n"}]}, f)
        with open(part3, "w", encoding="utf-8") as f:
            json.dump({"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 3, "total_parts": 3, "content": "    // PART 3\n}\n"}]}, f)

        report = self._write_report([part1, part2, part3], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 1)
        self.assertEqual(payload["split_files_reassembled"][0]["parts_reassembled"], 3)

        content = open(os.path.join(self.target_dir, "src", "BigService.java"), encoding="utf-8").read()
        self.assertEqual(content, "// PART 1\npublic class BigService {\n    // PART 2\n    public void run() {}\n    // PART 3\n}\n")

    def test_511_smart_split_file_out_of_order_chunks_xml(self):
        """Smart Split #2: Reassemble a 3-part XML file even when export chunks are listed out of order (3, 1, 2)."""
        def make_xml(idx, body):
            p = os.path.join(self.archive_dir, f"export_0{idx}.xml")
            with open(p, "w", encoding="utf-8") as f:
                f.write(
                    f'<?xml version="1.0" encoding="UTF-8"?>\n<export><files><file>'
                    f'<filename>data</filename><extension>sql</extension><path>/orig/my-workspace/db</path>'
                    f'<anonymized>false</anonymized><part_index>{idx}</part_index><total_parts>3</total_parts>'
                    f'<content><![CDATA[{body}]]></content></file></files></export>\n'
                )
            return p

        p1 = make_xml(1, "SELECT 1;\n")
        p2 = make_xml(2, "SELECT 2;\n")
        p3 = make_xml(3, "SELECT 3;\n")

        # Deliberately pass chunks in scrambled order: 3, 1, 2
        report = self._write_report([p3, p1, p2], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        content = open(os.path.join(self.target_dir, "db", "data.sql"), encoding="utf-8").read()
        self.assertEqual(content, "SELECT 1;\nSELECT 2;\nSELECT 3;\n")

    def test_512_smart_split_file_across_3_yaml_chunks_with_other_files(self):
        """Smart Split #3: Reassemble a 3-part YAML file interleaved with normal single-part files across 3 chunks."""
        c1 = os.path.join(self.archive_dir, "export_01.yaml")
        c2 = os.path.join(self.archive_dir, "export_02.yaml")
        c3 = os.path.join(self.archive_dir, "export_03.yaml")

        with open(c1, "w", encoding="utf-8") as f:
            f.write(
                'files:\n'
                '  - filename: "header"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    anonymized: false\n    content: |-\n      HEAD\n\n'
                '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 1\n    total_parts: 3\n    content: |-\n      L1\n\n'
            )
        with open(c2, "w", encoding="utf-8") as f:
            f.write(
                'files:\n'
                '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 2\n    total_parts: 3\n    content: |-\n      L2\n\n'
            )
        with open(c3, "w", encoding="utf-8") as f:
            f.write(
                'files:\n'
                '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 3\n    total_parts: 3\n    content: |-\n      L3\n\n'
                '  - filename: "footer"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    anonymized: false\n    content: |-\n      FOOT\n\n'
            )

        report = self._write_report([c1, c2, c3], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 3)
        self.assertEqual(open(os.path.join(self.target_dir, "logs", "huge.log"), encoding="utf-8").read(), "L1L2L3")
        self.assertEqual(open(os.path.join(self.target_dir, "header.txt"), encoding="utf-8").read(), "HEAD")
        self.assertEqual(open(os.path.join(self.target_dir, "footer.txt"), encoding="utf-8").read(), "FOOT")

    def test_513_smart_split_file_with_reverse_anonymization_across_3_parts(self):
        """Smart Split #4: Reassemble a 3-part anonymized file across 3 chunks and reverse anonymization on every part."""
        chunks = []
        for idx, tok in [(1, "__SECRET_0001__"), (2, "__SECRET_0002__"), (3, "__SECRET_0001__")]:
            p = os.path.join(self.archive_dir, f"export_0{idx}.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump({"files": [{
                    "filename": "secrets", "extension": "env", "path": "/orig/my-workspace",
                    "anonymized": True, "part_index": idx, "total_parts": 3,
                    "content": f"P{idx}={tok}\n"
                }]}, f)
            chunks.append(p)

        map_path = os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-anonymization-map.json")
        with open(map_path, "w", encoding="utf-8") as f:
            json.dump({"mappings": {"__SECRET_0001__": "ALPHA_KEY", "__SECRET_0002__": "BETA_KEY"}}, f)

        report = self._write_report(chunks, workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        content = open(os.path.join(self.target_dir, "secrets.env"), encoding="utf-8").read()
        self.assertEqual(content, "P1=ALPHA_KEY\nP2=BETA_KEY\nP3=ALPHA_KEY\n")

    def test_514_smart_end_to_end_exporter_split_then_importer_reassemble(self):
        """Smart Split #5: Full round-trip using files-exporter.py (--split-file-max-lines + --max-chunk) then files-importer.py."""
        if not EXPORTER_SCRIPT:
            self.skipTest("files-exporter.py not found")

        src_ws = os.path.join(self.test_dir, "source_ws")
        export_out = os.path.join(self.test_dir, "export_out")
        os.makedirs(os.path.join(src_ws, "pkg"), exist_ok=True)

        original_lines = [f"line_{i:03d} = {i}" for i in range(1, 31)]
        original_content = "\n".join(original_lines) + "\n"
        with open(os.path.join(src_ws, "pkg", "module.py"), "w", encoding="utf-8") as f:
            f.write(original_content)

        exp_res = subprocess.run(
            [
                sys.executable, EXPORTER_SCRIPT,
                "--src", src_ws,
                "--dest", export_out,
                "--format", "json",
                "--split-file-max-lines", "10",
                "--max-chunk", "0.1",
                "--no-timestamp",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(exp_res.returncode, 0, exp_res.stderr)

        report_path = os.path.join(export_out, "export-report.json")
        self.assertTrue(os.path.exists(report_path))
        report_data = json.loads(open(report_path, encoding="utf-8").read())
        self.assertEqual(report_data["results"]["summary"]["total_split_files"], 1)
        self.assertEqual(report_data["results"]["split_files"][0]["parts"], 3)

        imp_res = self._run_importer("--mode", "extract", "--report", report_path, "--target-dir", self.target_dir)
        self.assertEqual(imp_res.returncode, 0, imp_res.stderr)
        reconstructed = open(os.path.join(self.target_dir, "pkg", "module.py"), encoding="utf-8").read()
        self.assertEqual(reconstructed, original_content)


if __name__ == "__main__":
    unittest.main(verbosity=2)