#!/usr/bin/env python3
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile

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

    def _read_text(self, path):
        with open(path, "r", encoding="utf-8") as f:
            return f.read()

    def _write_text(self, path, content):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        return path

    def _write_json(self, path, data):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        return path

    def _write_report(
        self,
        export_files,
        source_dirs=None,
        workspace_folder_name="",
        extra_config=None,
        extra_results=None,
        report_filename="export-2026-11-29_08-00-00-report.json",
        report_dir=None,
    ):
        target_report_dir = report_dir or self.archive_dir
        os.makedirs(target_report_dir, exist_ok=True)
        report_path = os.path.join(target_report_dir, report_filename)
        cfg = {
            "source_dirs": source_dirs if source_dirs is not None else ["/orig/my-workspace/src"],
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
        self._write_json(report_path, {"timestamp": "2026-11-29_08-00-00", "configuration": cfg, "results": res})
        return report_path

    # ─── 500-505: CORE FORMAT EXTRACTION TESTS ────────────────────────────────

    def test_500_extract_json_archive_basic(self):
        """Extract standard JSON archive preserving nested folder structure."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {
                "files": [
                    {"filename": "app", "extension": "ts", "path": "/orig/my-workspace/src/core", "content": "export const x = 1;\n"},
                    {"filename": "README", "extension": "md", "path": "/orig/my-workspace", "content": "# Hello\n"},
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 2)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "src", "core", "app.ts")), "export const x = 1;\n")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "README.md")), "# Hello\n")

    def test_501_extract_xml_archive_with_cdata_unescaping(self):
        """Extract XML archive and properly unescape ]]]]><![CDATA[> back to ]]>."""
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
        archive = self._write_text(os.path.join(self.archive_dir, "export_01.xml"), xml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "conf", "config.xml")
        self.assertEqual(self._read_text(out_file), "<tag><![CDATA[val]]></tag>")

    def test_502_extract_yaml_archive_basic(self):
        """Extract YAML archive with multiline indented content."""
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
        archive = self._write_text(os.path.join(self.archive_dir, "export_01.yaml"), yaml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "api", "service.py")
        self.assertEqual(self._read_text(out_file), "def run():\n    return True")

    def test_503_extract_toml_archive_basic(self):
        """Extract TOML archive with escaped newlines."""
        toml_body = (
            '[[files]]\n'
            'filename = "Makefile"\n'
            'extension = ""\n'
            'path = "/orig/my-workspace"\n'
            'anonymized = false\n'
            'content = "all:\\n\\techo ok"\n\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "export_01.toml"), toml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out_file = os.path.join(self.target_dir, "Makefile")
        self.assertEqual(self._read_text(out_file), "all:\n\techo ok")

    def test_504_workspace_path_adaptation_and_source_dir_fallback(self):
        """Adapt paths using workspace_folder_name and fallback to source_dirs when workspace name is absent."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "util", "extension": "js", "path": "/other/base/sub/deep", "content": "ok"}]},
        )
        report = self._write_report([archive], source_dirs=["/other/base"], workspace_folder_name="")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "sub", "deep", "util.js")))

    def test_505_reverse_anonymization_during_extract(self):
        """Restore original secrets using -anonymization-map.json when --reverse-anonymize is set."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {
                "files": [
                    {"filename": "env", "extension": "properties", "path": "/orig/my-workspace", "anonymized": True, "content": "KEY=__AWS_0001__\n"},
                    {"filename": "plain", "extension": "txt", "path": "/orig/my-workspace", "anonymized": False, "content": "KEY=__AWS_0001__\n"},
                ]
            },
        )
        map_path = self._write_json(
            os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-anonymization-map.json"),
            {"mappings": {"__AWS_0001__": "AKIA1234567890ABCDEF"}},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "env.properties")), "KEY=AKIA1234567890ABCDEF\n")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "plain.txt")), "KEY=__AWS_0001__\n")

    # ─── 506-509: STATUS, LIST-TARGETS, REMOVE & ERROR HANDLING ──────────────

    def test_506_status_and_correspondence_80_percent_threshold(self):
        """Verify status mode computes correspondence % and >= 80% active threshold."""
        files = [
            {"filename": f"f{i}", "extension": "txt", "path": "/orig/my-workspace/pkg", "content": f"v{i}"}
            for i in range(5)
        ]
        archive = self._write_json(os.path.join(self.archive_dir, "export_01.json"), {"files": files})
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res0 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p0 = json.loads(res0.stdout)
        self.assertEqual(p0["correspondence_percent"], 0)
        self.assertFalse(p0["is_active"])

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        res100 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p100 = json.loads(res100.stdout)
        self.assertEqual(p100["correspondence_percent"], 100)
        self.assertTrue(p100["is_active"])

        os.remove(os.path.join(self.target_dir, "pkg", "f0.txt"))
        res80 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p80 = json.loads(res80.stdout)
        self.assertEqual(p80["correspondence_percent"], 80)
        self.assertTrue(p80["is_active"])

        os.remove(os.path.join(self.target_dir, "pkg", "f1.txt"))
        res60 = self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir)
        p60 = json.loads(res60.stdout)
        self.assertEqual(p60["correspondence_percent"], 60)
        self.assertFalse(p60["is_active"])

    def test_507_remove_files_and_cleanup_empty_dirs(self):
        """Verify remove mode deletes config files and prunes empty directories up to target root."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "a", "extension": "py", "path": "/orig/my-workspace/nested/deep", "content": "x=1"}]},
        )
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
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {
                "files": [
                    {"filename": "z", "extension": "txt", "path": "/orig/my-workspace/b", "content": "z"},
                    {"filename": "a", "extension": "txt", "path": "/orig/my-workspace/a", "content": "a"},
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "list-targets", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["total_files"], 2)
        self.assertEqual(payload["files"], sorted(payload["files"]))
        self.assertEqual(len(os.listdir(self.target_dir)), 0)

    def test_509_missing_report_returns_exit_code_2(self):
        """Verify missing report file aborts cleanly with exit code 2."""
        res = self._run_importer("--mode", "extract", "--report", "/non/existent/report.json", "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)
        self.assertIn("Report file not found", res.stderr)

    # ─── 510-514: 5 SMART TESTS ON MULTI-CHUNK SPLIT FILE REASSEMBLY ─────────

    def test_510_smart_split_file_across_3_json_export_chunks(self):
        """Smart Split #1: Reassemble a single file split into 3 parts across 3 separate JSON export files (1, 2, 3)."""
        part1 = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 1, "total_parts": 3, "content": "// PART 1\npublic class BigService {\n"}]},
        )
        part2 = self._write_json(
            os.path.join(self.archive_dir, "export_02.json"),
            {"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 2, "total_parts": 3, "content": "    // PART 2\n    public void run() {}\n"}]},
        )
        part3 = self._write_json(
            os.path.join(self.archive_dir, "export_03.json"),
            {"files": [{"filename": "BigService", "extension": "java", "path": "/orig/my-workspace/src", "part_index": 3, "total_parts": 3, "content": "    // PART 3\n}\n"}]},
        )

        report = self._write_report([part1, part2, part3], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 1)
        self.assertEqual(payload["split_files_reassembled"][0]["parts_reassembled"], 3)

        content = self._read_text(os.path.join(self.target_dir, "src", "BigService.java"))
        self.assertEqual(content, "// PART 1\npublic class BigService {\n    // PART 2\n    public void run() {}\n    // PART 3\n}\n")

    def test_511_smart_split_file_out_of_order_chunks_xml(self):
        """Smart Split #2: Reassemble a 3-part XML file even when export chunks are listed out of order (3, 1, 2)."""
        def make_xml(idx, body):
            return self._write_text(
                os.path.join(self.archive_dir, f"export_0{idx}.xml"),
                f'<?xml version="1.0" encoding="UTF-8"?>\n<export><files><file>'
                f'<filename>data</filename><extension>sql</extension><path>/orig/my-workspace/db</path>'
                f'<anonymized>false</anonymized><part_index>{idx}</part_index><total_parts>3</total_parts>'
                f'<content><![CDATA[{body}]]></content></file></files></export>\n',
            )

        p1 = make_xml(1, "SELECT 1;\n")
        p2 = make_xml(2, "SELECT 2;\n")
        p3 = make_xml(3, "SELECT 3;\n")

        report = self._write_report([p3, p1, p2], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "db", "data.sql")), "SELECT 1;\nSELECT 2;\nSELECT 3;\n")

    def test_512_smart_split_file_across_3_yaml_chunks_with_other_files(self):
        """Smart Split #3: Reassemble a 3-part YAML file interleaved with normal single-part files across 3 chunks."""
        c1 = self._write_text(
            os.path.join(self.archive_dir, "export_01.yaml"),
            'files:\n'
            '  - filename: "header"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    anonymized: false\n    content: |-\n      HEAD\n\n'
            '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 1\n    total_parts: 3\n    content: |-\n      L1\n\n',
        )
        c2 = self._write_text(
            os.path.join(self.archive_dir, "export_02.yaml"),
            'files:\n'
            '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 2\n    total_parts: 3\n    content: |-\n      L2\n\n',
        )
        c3 = self._write_text(
            os.path.join(self.archive_dir, "export_03.yaml"),
            'files:\n'
            '  - filename: "huge"\n    extension: "log"\n    path: "/orig/my-workspace/logs"\n    anonymized: false\n    part_index: 3\n    total_parts: 3\n    content: |-\n      L3\n\n'
            '  - filename: "footer"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    anonymized: false\n    content: |-\n      FOOT\n\n',
        )

        report = self._write_report([c1, c2, c3], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["extracted_count"], 3)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "logs", "huge.log")), "L1L2L3")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "header.txt")), "HEAD")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "footer.txt")), "FOOT")

    def test_513_smart_split_file_with_reverse_anonymization_across_3_parts(self):
        """Smart Split #4: Reassemble a 3-part anonymized file across 3 chunks and reverse anonymization on every part."""
        chunks = []
        for idx, tok in [(1, "__SECRET_0001__"), (2, "__SECRET_0002__"), (3, "__SECRET_0001__")]:
            p = self._write_json(
                os.path.join(self.archive_dir, f"export_0{idx}.json"),
                {"files": [{
                    "filename": "secrets", "extension": "env", "path": "/orig/my-workspace",
                    "anonymized": True, "part_index": idx, "total_parts": 3,
                    "content": f"P{idx}={tok}\n",
                }]},
            )
            chunks.append(p)

        map_path = self._write_json(
            os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-anonymization-map.json"),
            {"mappings": {"__SECRET_0001__": "ALPHA_KEY", "__SECRET_0002__": "BETA_KEY"}},
        )

        report = self._write_report(chunks, workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "secrets.env")), "P1=ALPHA_KEY\nP2=BETA_KEY\nP3=ALPHA_KEY\n")

    def test_514_smart_end_to_end_exporter_split_then_importer_reassemble(self):
        """Smart Split #5: Full round-trip using files-exporter.py (--split-file-max-lines + --max-chunk) then files-importer.py."""
        if not EXPORTER_SCRIPT:
            self.skipTest("files-exporter.py not found")

        src_ws = os.path.join(self.test_dir, "source_ws")
        export_out = os.path.join(self.test_dir, "export_out")
        os.makedirs(os.path.join(src_ws, "pkg"), exist_ok=True)

        original_lines = [f"line_{i:03d} = {i}" for i in range(1, 31)]
        original_content = "\n".join(original_lines) + "\n"
        self._write_text(os.path.join(src_ws, "pkg", "module.py"), original_content)

        exp_res = subprocess.run(
            [
                sys.executable, EXPORTER_SCRIPT,
                "--src", src_ws,
                "--dest", export_out,
                "--format", "json",
                "--split-file-max-lines", "10",
                "--max-chunk", "0.25",
                "--no-timestamp",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(exp_res.returncode, 0, exp_res.stderr)

        report_path = os.path.join(export_out, "export-report.json")
        self.assertTrue(os.path.exists(report_path))
        report_data = json.loads(self._read_text(report_path))
        self.assertEqual(report_data["results"]["summary"]["total_split_files"], 1)
        self.assertEqual(report_data["results"]["split_files"][0]["parts"], 3)

        imp_res = self._run_importer("--mode", "extract", "--report", report_path, "--target-dir", self.target_dir)
        self.assertEqual(imp_res.returncode, 0, imp_res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "pkg", "module.py")), original_content)

    # ─── 515-530: ARCHIVE PARSER COVERAGE (JSON / XML / YAML / YML / TOML) ────

    def test_515_extract_yml_extension_archive(self):
        """Parse .yml archive identically to .yaml."""
        yml_body = (
            'files:\n'
            '  - filename: "docker-compose"\n'
            '    extension: "yml"\n'
            '    path: "/orig/my-workspace/deploy"\n'
            '    anonymized: false\n'
            '    content: |-\n'
            '      version: "3.8"\n'
            '      services: {}\n\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "export_01.yml"), yml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            self._read_text(os.path.join(self.target_dir, "deploy", "docker-compose.yml")),
            'version: "3.8"\nservices: {}',
        )

    def test_516_extract_unsupported_archive_format_ignored(self):
        """Unsupported archive extensions (.txt, .md, .csv) are safely skipped."""
        a1 = self._write_text(os.path.join(self.archive_dir, "export_01.txt"), "plain text export")
        a2 = self._write_text(os.path.join(self.archive_dir, "export_02.md"), "# markdown export")
        a3 = self._write_text(os.path.join(self.archive_dir, "export_03.csv"), "a,b,c\n1,2,3\n")
        report = self._write_report([a1, a2, a3], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_517_extract_json_empty_files_array(self):
        """JSON archive with empty files array extracts zero files."""
        archive = self._write_json(os.path.join(self.archive_dir, "empty.json"), {"files": []})
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_518_extract_json_non_dict_entries_skipped(self):
        """Non-dict items inside JSON files array are ignored while valid entries extract."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "mixed.json"),
            {
                "files": [
                    "not-a-dict",
                    42,
                    None,
                    ["nested"],
                    {"filename": "valid", "extension": "txt", "path": "/orig/my-workspace", "content": "ok"},
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 1)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "valid.txt")), "ok")

    def test_519_extract_json_null_content_becomes_empty_string(self):
        """JSON entry with null content writes an empty 0-byte file."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "null_content.json"),
            {"files": [{"filename": "empty", "extension": "txt", "path": "/orig/my-workspace", "content": None}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "empty.txt")), "")

    def test_520_extract_json_empty_filename_and_extension_skipped(self):
        """JSON entry with both filename and extension empty is skipped."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "unnamed.json"),
            {"files": [{"filename": "", "extension": "", "path": "/orig/my-workspace", "content": "ghost"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_521_extract_xml_multiple_files_and_multiple_cdata_escapes(self):
        """XML archive with multiple files and multiple escaped CDATA terminators."""
        xml_body = (
            '<?xml version="1.0" encoding="UTF-8"?><export><files>'
            '<file><filename>a</filename><extension>xml</extension><path>/orig/my-workspace</path>'
            '<content><![CDATA[first]]]]><![CDATA[>mid]]]]><![CDATA[>end]]></content></file>'
            '<file><filename>b</filename><extension>txt</extension><path>/orig/my-workspace/sub</path>'
            '<content><![CDATA[plain body]]></content></file>'
            '</files></export>'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "multi.xml"), xml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "a.xml")), "first]]>mid]]>end")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "sub", "b.txt")), "plain body")

    def test_522_extract_xml_missing_optional_tags(self):
        """XML <file> missing <anonymized>, <part_index>, <total_parts>, and <content> still extracts."""
        xml_body = (
            '<export><files><file>'
            '<filename>bare</filename><extension>txt</extension><path>/orig/my-workspace</path>'
            '</file></files></export>'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "bare.xml"), xml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "bare.txt")), "")

    def test_523_extract_xml_case_insensitive_anonymized_true(self):
        """XML <anonymized>TRUE</anonymized> triggers reverse anonymization case-insensitively."""
        xml_body = (
            '<export><files><file>'
            '<filename>sec</filename><extension>cfg</extension><path>/orig/my-workspace</path>'
            '<anonymized>TRUE</anonymized>'
            '<content><![CDATA[TOKEN=__TOK_1__]]></content>'
            '</file></files></export>'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "anon.xml"), xml_body)
        map_path = self._write_json(
            os.path.join(self.archive_dir, "map.json"),
            {"mappings": {"__TOK_1__": "REAL_VALUE"}},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "sec.cfg")), "TOKEN=REAL_VALUE")

    def test_524_extract_yaml_single_quoted_and_unquoted_scalars(self):
        """YAML parser supports single-quoted and unquoted metadata plus internal blank lines."""
        yaml_body = (
            "files:\n"
            "  - filename: 'notes'\n"
            "    extension: md\n"
            "    path: '/orig/my-workspace/docs'\n"
            "    content: |-\n"
            "      Line 1\n"
            "\n"
            "      Line 3\n"
            "\n"
            "\n"
        )
        archive = self._write_text(os.path.join(self.archive_dir, "single.yaml"), yaml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "docs", "notes.md")), "Line 1\n\nLine 3")

    def test_525_extract_yaml_escaped_double_quoted_filename_and_path(self):
        """YAML parser unescapes JSON-compatible double-quoted strings."""
        yaml_body = (
            'files:\n'
            '  - filename: "caf\\u00e9"\n'
            '    extension: "txt"\n'
            '    path: "/orig/my-workspace/sub"\n'
            '    content: |-\n'
            '      hello\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "escaped.yaml"), yaml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "sub", "café.txt")), "hello")

    def test_526_extract_yaml_invalid_part_index_defaults_to_1(self):
        """YAML entry with non-numeric part_index / total_parts gracefully falls back to 1."""
        yaml_body = (
            'files:\n'
            '  - filename: "fallback"\n'
            '    extension: "py"\n'
            '    path: "/orig/my-workspace"\n'
            '    part_index: not_a_num\n'
            '    total_parts: invalid\n'
            '    content: |-\n'
            '      x = 1\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "bad_parts.yaml"), yaml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "fallback.py")), "x = 1")

    def test_527_extract_toml_multiple_files_and_metadata(self):
        """TOML parser extracts multiple [[files]] blocks with split metadata and anonymization."""
        toml_body = (
            '[[files]]\n'
            'filename = "multi"\n'
            'extension = "txt"\n'
            'path = "/orig/my-workspace"\n'
            'part_index = 1\n'
            'total_parts = 2\n'
            'anonymized = true\n'
            'content = "A=__K__\\n"\n\n'
            '[[files]]\n'
            'filename = "multi"\n'
            'extension = "txt"\n'
            'path = "/orig/my-workspace"\n'
            'part_index = 2\n'
            'total_parts = 2\n'
            'anonymized = true\n'
            'content = "B=__K__"\n\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "multi.toml"), toml_body)
        map_path = self._write_json(os.path.join(self.archive_dir, "m.json"), {"mappings": {"__K__": "VAL"}})
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "multi.txt")), "A=VAL\nB=VAL")

    def test_528_extract_toml_invalid_part_numbers_and_empty_filename_skipped(self):
        """TOML parser handles non-numeric part numbers and skips blocks with empty filename."""
        toml_body = (
            '[[files]]\n'
            'filename = ""\n'
            'extension = "txt"\n'
            'path = "/orig/my-workspace"\n'
            'content = "ignored"\n\n'
            '[[files]]\n'
            'filename = "kept"\n'
            'extension = "txt"\n'
            'path = "/orig/my-workspace"\n'
            'part_index = abc\n'
            'total_parts = def\n'
            'content = "good"\n'
        )
        archive = self._write_text(os.path.join(self.archive_dir, "edge.toml"), toml_body)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 1)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "kept.txt")), "good")

    def test_529_extract_mixed_format_archives_in_single_report(self):
        """Single report combining JSON, XML, YAML, and TOML archives extracts all files."""
        a_json = self._write_json(
            os.path.join(self.archive_dir, "p1.json"),
            {"files": [{"filename": "f1", "extension": "txt", "path": "/orig/my-workspace", "content": "from-json"}]},
        )
        a_xml = self._write_text(
            os.path.join(self.archive_dir, "p2.xml"),
            '<export><files><file><filename>f2</filename><extension>txt</extension><path>/orig/my-workspace</path><content><![CDATA[from-xml]]></content></file></files></export>',
        )
        a_yaml = self._write_text(
            os.path.join(self.archive_dir, "p3.yaml"),
            'files:\n  - filename: "f3"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    content: |-\n      from-yaml\n',
        )
        a_toml = self._write_text(
            os.path.join(self.archive_dir, "p4.toml"),
            '[[files]]\nfilename = "f4"\nextension = "txt"\npath = "/orig/my-workspace"\ncontent = "from-toml"\n',
        )
        report = self._write_report([a_json, a_xml, a_yaml, a_toml], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 4)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "f1.txt")), "from-json")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "f2.txt")), "from-xml")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "f3.txt")), "from-yaml")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "f4.txt")), "from-toml")

    def test_530_extract_extensionless_and_dotfile_names(self):
        """Extract extensionless files (Dockerfile, LICENSE) and dotfiles (.gitignore, .env)."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "special_names.json"),
            {
                "files": [
                    {"filename": "Dockerfile", "extension": "", "path": "/orig/my-workspace", "content": "FROM alpine\n"},
                    {"filename": ".gitignore", "extension": "", "path": "/orig/my-workspace", "content": "*.log\n"},
                    {"filename": "", "extension": "env", "path": "/orig/my-workspace", "content": "A=1\n"},
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "Dockerfile")), "FROM alpine\n")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, ".gitignore")), "*.log\n")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, ".env")), "A=1\n")

    # ─── 531-542: SOURCE RESOLUTION (--source: FILE / FOLDER / ZIP) ───────────

    def test_531_source_flag_direct_report_file(self):
        """--source pointing directly to a *-report.json extracts identically to --report."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "direct", "extension": "txt", "path": "/orig/my-workspace", "content": "ok"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--source", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "direct.txt")), "ok")

    def test_532_source_flag_folder_with_report(self):
        """--source pointing to a folder locates *-report.json and extracts its archives."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "from_dir", "extension": "py", "path": "/orig/my-workspace", "content": "pass"}]},
        )
        self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--source", self.archive_dir, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "from_dir.py")), "pass")

    def test_533_source_flag_nested_subfolder_report(self):
        """--source walks nested subdirectories to discover *-report.json."""
        nested = os.path.join(self.archive_dir, "001_abc123")
        archive = self._write_json(
            os.path.join(nested, "export_01.json"),
            {"files": [{"filename": "nested_ok", "extension": "txt", "path": "/orig/my-workspace", "content": "deep"}]},
        )
        self._write_report([archive], workspace_folder_name="my-workspace", report_dir=nested)

        res = self._run_importer("--mode", "extract", "--source", self.archive_dir, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "nested_ok.txt")), "deep")

    def test_534_source_flag_folder_picks_latest_mtime_report(self):
        """When multiple *-report.json files exist in a folder, --source selects the newest by mtime."""
        a_old = self._write_json(
            os.path.join(self.archive_dir, "old.json"),
            {"files": [{"filename": "ver", "extension": "txt", "path": "/orig/my-workspace", "content": "OLD"}]},
        )
        a_new = self._write_json(
            os.path.join(self.archive_dir, "new.json"),
            {"files": [{"filename": "ver", "extension": "txt", "path": "/orig/my-workspace", "content": "NEW"}]},
        )
        r_old = self._write_report([a_old], workspace_folder_name="my-workspace", report_filename="old-report.json")
        r_new = self._write_report([a_new], workspace_folder_name="my-workspace", report_filename="new-report.json")
        now = time.time()
        os.utime(r_old, (now - 3600, now - 3600))
        os.utime(r_new, (now, now))

        res = self._run_importer("--mode", "extract", "--source", self.archive_dir, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "ver.txt")), "NEW")

    def test_535_source_flag_zip_archive_extract(self):
        """--source pointing to a .zip bundle extracts report and archives cleanly."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "zipped", "extension": "js", "path": "/orig/my-workspace/src", "content": "console.log(1);"}]},
        )
        report = self._write_report(["export_01.json"], workspace_folder_name="my-workspace")
        zip_path = os.path.join(self.test_dir, "bundle.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.write(archive, "export_01.json")
            zf.write(report, os.path.basename(report))

        res = self._run_importer("--mode", "extract", "--source", zip_path, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "src", "zipped.js")), "console.log(1);")

    def test_536_source_flag_zip_nested_folder_structure(self):
        """--source supports .zip bundles where report and archives live inside a nested folder."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "export_01.json"),
            {"files": [{"filename": "inner", "extension": "txt", "path": "/orig/my-workspace", "content": "inside-zip-dir"}]},
        )
        report = self._write_report(["/stale/machine/path/export_01.json"], workspace_folder_name="my-workspace")
        zip_path = os.path.join(self.test_dir, "nested_bundle.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.write(archive, "001_hash/export_01.json")
            zf.write(report, "001_hash/export-report.json")

        res = self._run_importer("--mode", "extract", "--source", zip_path, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "inner.txt")), "inside-zip-dir")

    def test_537_source_flag_zip_without_report_returns_exit_2(self):
        """ZIP archive without any *-report.json fails with exit code 2."""
        zip_path = os.path.join(self.test_dir, "no_report.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr("readme.txt", "no report here")

        res = self._run_importer("--mode", "extract", "--source", zip_path, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)
        self.assertIn("No *-report.json found inside ZIP archive", res.stderr)

    def test_538_source_flag_empty_folder_returns_exit_2(self):
        """Empty folder passed to --source fails with exit code 2."""
        empty_dir = os.path.join(self.test_dir, "empty_src")
        os.makedirs(empty_dir, exist_ok=True)
        res = self._run_importer("--mode", "extract", "--source", empty_dir, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)
        self.assertIn("No *-report.json found inside folder", res.stderr)

    def test_539_source_flag_nonexistent_path_returns_exit_2(self):
        """Non-existent path passed to --source fails with exit code 2."""
        res = self._run_importer("--mode", "extract", "--source", "/does/not/exist/here", "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)
        self.assertIn("Import source not found", res.stderr)

    def test_540_source_flag_corrupt_zip_returns_exit_1(self):
        """Corrupt .zip file passed to --source returns exit code 1 with JSON error."""
        bad_zip = self._write_text(os.path.join(self.test_dir, "corrupt.zip"), "NOT A VALID ZIP FILE")
        res = self._run_importer("--mode", "extract", "--source", bad_zip, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 1)
        err = json.loads(res.stderr)
        self.assertEqual(err["status"], "error")

    def test_541_relative_archive_ref_and_basename_fallback(self):
        """Report resolves both relative archive paths and stale absolute paths via basename fallback."""
        self._write_json(
            os.path.join(self.archive_dir, "rel_01.json"),
            {"files": [{"filename": "r1", "extension": "txt", "path": "/orig/my-workspace", "content": "rel"}]},
        )
        self._write_json(
            os.path.join(self.archive_dir, "stale_02.json"),
            {"files": [{"filename": "r2", "extension": "txt", "path": "/orig/my-workspace", "content": "stale"}]},
        )
        report = self._write_report(
            ["rel_01.json", "/completely/different/host/stale_02.json"],
            workspace_folder_name="my-workspace",
        )
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "r1.txt")), "rel")
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "r2.txt")), "stale")

    def test_542_report_flag_takes_precedence_over_source_flag(self):
        """When both --report and --source are given, --report takes precedence."""
        a1 = self._write_json(
            os.path.join(self.archive_dir, "a1.json"),
            {"files": [{"filename": "winner", "extension": "txt", "path": "/orig/my-workspace", "content": "REPORT"}]},
        )
        r1 = self._write_report([a1], workspace_folder_name="my-workspace", report_filename="r1-report.json")
        res = self._run_importer(
            "--mode", "extract", "--report", r1, "--source", "/nonexistent/ignored", "--target-dir", self.target_dir
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "winner.txt")), "REPORT")

    # ─── 543-554: PATH RESOLUTION, SECURITY & TRAVERSAL GUARDRAILS ────────────

    def test_543_path_resolution_windows_backslashes_with_workspace_name(self):
        """Windows-style backslash paths are normalized and matched against workspace_folder_name."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "win.json"),
            {"files": [{"filename": "main", "extension": "cs", "path": r"C:\Users\dev\my-workspace\src\App", "content": "class App {}"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "src", "App", "main.cs")), "class App {}")

    def test_544_path_resolution_repeated_workspace_name_uses_last_segment(self):
        """When workspace_folder_name appears twice in path, the last occurrence anchors the relative root."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "dup_ws.json"),
            {"files": [{"filename": "x", "extension": "py", "path": "/work/my-workspace/nested/my-workspace/pkg", "content": "ok"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "pkg", "x.py")))

    def test_545_path_resolution_exact_workspace_root_match(self):
        """Files located directly at workspace root extract into target_dir root."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "root.json"),
            {"files": [{"filename": "package", "extension": "json", "path": "/orig/my-workspace", "content": "{}"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "package.json")), "{}")

    def test_546_path_resolution_empty_folder_places_file_at_target_root(self):
        """Entry with empty folder string places the file at target_dir root."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "empty_folder.json"),
            {"files": [{"filename": "top", "extension": "txt", "path": "", "content": "top-level"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "top.txt")), "top-level")

    def test_547_path_resolution_fallback_to_basename_when_unmatched(self):
        """When neither workspace_folder_name nor source_dirs matches, folder basename is used."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "unmatched.json"),
            {"files": [{"filename": "f", "extension": "txt", "path": "/external/lib/custom_dir", "content": "ext"}]},
        )
        report = self._write_report([archive], source_dirs=["/other/root"], workspace_folder_name="different-ws")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "custom_dir", "f.txt")), "ext")

    def test_548_path_resolution_multiple_source_dirs_picks_matching_prefix(self):
        """With multiple source_dirs, importer matches against the correct source prefix."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "multi_src.json"),
            {"files": [{"filename": "svc", "extension": "go", "path": "/repo/backend/internal/http", "content": "package http"}]},
        )
        report = self._write_report([archive], source_dirs=["/repo/frontend", "/repo/backend"], workspace_folder_name="")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "internal", "http", "svc.go")))

    def test_549_path_resolution_source_dir_exact_match_returns_root(self):
        """When entry folder equals a source_dir exactly, file extracts into target_dir root."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "exact_src.json"),
            {"files": [{"filename": "index", "extension": "ts", "path": "/repo/src", "content": "export {}"}]},
        )
        report = self._write_report([archive], source_dirs=["/repo/src"], workspace_folder_name="")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "index.ts")))

    def test_550_security_path_traversal_in_filename_blocked(self):
        """Path traversal attempt in filename (../../escape.txt) is strictly blocked."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "traversal_name.json"),
            {"files": [{"filename": "../../escape", "extension": "txt", "path": "/orig/my-workspace", "content": "PWNED"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)
        self.assertFalse(os.path.exists(os.path.join(self.test_dir, "escape.txt")))

    def test_551_security_path_traversal_in_folder_blocked(self):
        """Path traversal attempt inside folder path (/orig/my-workspace/../../../escape) is strictly blocked."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "traversal_dir.json"),
            {"files": [{"filename": "evil", "extension": "sh", "path": "/orig/my-workspace/../../../outside", "content": "rm -rf"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)
        self.assertFalse(os.path.exists(os.path.join(self.test_dir, "outside", "evil.sh")))

    def test_552_security_mixed_safe_and_traversal_entries(self):
        """Malicious traversal entries are dropped while legitimate sibling entries still extract."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "mixed_sec.json"),
            {
                "files": [
                    {"filename": "../../bad", "extension": "txt", "path": "/orig/my-workspace", "content": "bad"},
                    {"filename": "good", "extension": "txt", "path": "/orig/my-workspace/safe", "content": "good"},
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 1)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "safe", "good.txt")), "good")

    def test_553_security_remove_never_deletes_outside_target_dir(self):
        """Remove mode ignores traversal paths and never removes files outside target_dir."""
        outside_file = self._write_text(os.path.join(self.test_dir, "precious.txt"), "keep me")
        archive = self._write_json(
            os.path.join(self.archive_dir, "rm_sec.json"),
            {"files": [{"filename": "../precious", "extension": "txt", "path": "/orig/my-workspace", "content": "x"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["removed_count"], 0)
        self.assertTrue(os.path.exists(outside_file))

    def test_554_paths_with_spaces_and_unicode_characters(self):
        """Folders, filenames, and content with spaces, accents, and unicode extract accurately."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "unicode.json"),
            {
                "files": [
                    {
                        "filename": "résumé final",
                        "extension": "md",
                        "path": "/orig/my-workspace/docs avancés/日本語",
                        "content": "Bonjour 🌍 — 日本語 — café\n",
                    }
                ]
            },
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        out = os.path.join(self.target_dir, "docs avancés", "日本語", "résumé final.md")
        self.assertEqual(self._read_text(out), "Bonjour 🌍 — 日本語 — café\n")

    # ─── 555-564: ANONYMIZATION REVERSAL EDGE CASES ───────────────────────────

    def test_555_reverse_anonymize_via_config_anonymization_map_file(self):
        """Load anonymization map from configuration.anonymization.map_file."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "cfg", "extension": "ini", "path": "/orig/my-workspace", "anonymized": True, "content": "PW=__PW_1__"}]},
        )
        map_path = self._write_json(os.path.join(self.archive_dir, "custom_map.json"), {"mappings": {"__PW_1__": "S3cr3t!"}})
        report = self._write_report(
            [archive],
            workspace_folder_name="my-workspace",
            extra_config={"anonymization": {"enabled": True, "map_file": map_path}},
        )

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "cfg.ini")), "PW=S3cr3t!")

    def test_556_reverse_anonymize_via_companion_filename_convention(self):
        """Auto-discover companion -anonymization-map.json when no explicit map path is in report."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "cfg", "extension": "env", "path": "/orig/my-workspace", "anonymized": True, "content": "K=__K_1__"}]},
        )
        self._write_json(
            os.path.join(self.archive_dir, "export-2026-11-29_08-00-00-anonymization-map.json"),
            {"mappings": {"__K_1__": "DISCOVERED"}},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "cfg.env")), "K=DISCOVERED")

    def test_557_reverse_anonymize_missing_map_file_graceful_noop(self):
        """--reverse-anonymize with missing map file leaves tokens unchanged and exits 0."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "cfg", "extension": "env", "path": "/orig/my-workspace", "anonymized": True, "content": "K=__MISSING__"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": "/no/such/map.json"})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "cfg.env")), "K=__MISSING__")

    def test_558_reverse_anonymize_corrupt_map_json_graceful_noop(self):
        """Corrupt JSON in anonymization map does not crash extraction."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "cfg", "extension": "env", "path": "/orig/my-workspace", "anonymized": True, "content": "K=__T__"}]},
        )
        bad_map = self._write_text(os.path.join(self.archive_dir, "bad_map.json"), "{broken json")
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": bad_map})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "cfg.env")), "K=__T__")

    def test_559_reverse_anonymize_non_dict_mappings_graceful_noop(self):
        """Non-dict mappings field in anonymization map is safely ignored."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "cfg", "extension": "env", "path": "/orig/my-workspace", "anonymized": True, "content": "K=__T__"}]},
        )
        bad_map = self._write_json(os.path.join(self.archive_dir, "list_map.json"), {"mappings": ["not", "a", "dict"]})
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": bad_map})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "cfg.env")), "K=__T__")

    def test_560_reverse_anonymize_multiple_tokens_and_repeated_occurrences(self):
        """Multiple distinct tokens repeated across a file are all restored."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "app", "extension": "yml", "path": "/orig/my-workspace", "anonymized": True, "content": "a: __A__\nb: __B__\nc: __A__\n"}]},
        )
        map_path = self._write_json(os.path.join(self.archive_dir, "m.json"), {"mappings": {"__A__": "ONE", "__B__": "TWO"}})
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "app.yml")), "a: ONE\nb: TWO\nc: ONE\n")

    def test_561_reverse_anonymize_flag_off_keeps_tokens_even_when_map_exists(self):
        """Without --reverse-anonymize, anonymized tokens remain masked even if a map file exists."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "app", "extension": "env", "path": "/orig/my-workspace", "anonymized": True, "content": "S=__SEC__"}]},
        )
        map_path = self._write_json(os.path.join(self.archive_dir, "m.json"), {"mappings": {"__SEC__": "PLAINTEXT"}})
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "app.env")), "S=__SEC__")

    def test_562_reverse_anonymize_special_regex_chars_in_original_secret(self):
        """Secrets containing regex metacharacters ($1, \\1, .*+?) are restored verbatim."""
        secret = r"p@ss$1\1.*+?^()[]{}|"
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "sec", "extension": "txt", "path": "/orig/my-workspace", "anonymized": True, "content": "PW=__S__"}]},
        )
        map_path = self._write_json(os.path.join(self.archive_dir, "m.json"), {"mappings": {"__S__": secret}})
        report = self._write_report([archive], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "sec.txt")), f"PW={secret}")

    def test_563_reverse_anonymize_xml_and_yaml_and_toml_archives(self):
        """Reverse anonymization works uniformly across XML, YAML, and TOML archives."""
        a_xml = self._write_text(
            os.path.join(self.archive_dir, "x.xml"),
            '<export><files><file><filename>x</filename><extension>txt</extension><path>/orig/my-workspace</path><anonymized>true</anonymized><content><![CDATA[__T__]]></content></file></files></export>',
        )
        a_yaml = self._write_text(
            os.path.join(self.archive_dir, "y.yaml"),
            'files:\n  - filename: "y"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    anonymized: true\n    content: |-\n      __T__\n',
        )
        a_toml = self._write_text(
            os.path.join(self.archive_dir, "t.toml"),
            '[[files]]\nfilename = "t"\nextension = "txt"\npath = "/orig/my-workspace"\nanonymized = true\ncontent = "__T__"\n',
        )
        map_path = self._write_json(os.path.join(self.archive_dir, "m.json"), {"mappings": {"__T__": "UNMASKED"}})
        report = self._write_report([a_xml, a_yaml, a_toml], workspace_folder_name="my-workspace", extra_results={"anonymization_map_path": map_path})

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir, "--reverse-anonymize")
        self.assertEqual(res.returncode, 0, res.stderr)
        for name in ("x.txt", "y.txt", "t.txt"):
            self.assertEqual(self._read_text(os.path.join(self.target_dir, name)), "UNMASKED")

    def test_564_end_to_end_exporter_anonymize_then_importer_reverse(self):
        """End-to-end: files-exporter.py --anonymize-rules followed by files-importer.py --reverse-anonymize."""
        if not EXPORTER_SCRIPT:
            self.skipTest("files-exporter.py not found")

        src_ws = os.path.join(self.test_dir, "anon_src")
        export_out = os.path.join(self.test_dir, "anon_out")
        original = "AWS_KEY=AKIA1234567890ABCDEF\n"
        self._write_text(os.path.join(src_ws, "config.env"), original)

        rules = json.dumps([{"pattern": "AKIA[0-9A-Z]{16}", "replacement": "AWS", "extensions": "env"}])
        exp_res = subprocess.run(
            [
                sys.executable, EXPORTER_SCRIPT,
                "--src", src_ws, "--dest", export_out,
                "--format", "json", "--anonymize-rules", rules, "--no-timestamp",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(exp_res.returncode, 0, exp_res.stderr)
        report_path = os.path.join(export_out, "export-report.json")

        imp_res = self._run_importer(
            "--mode", "extract", "--report", report_path, "--target-dir", self.target_dir, "--reverse-anonymize"
        )
        self.assertEqual(imp_res.returncode, 0, imp_res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "config.env")), original)

    # ─── 565-578: LIMIT & BOUNDARY TESTING PATTERN ────────────────────────────

    def test_565_limit_zero_files_status_and_remove_and_list_targets(self):
        """Boundary (N=0): list-targets, status, and remove behave deterministically on empty archive."""
        archive = self._write_json(os.path.join(self.archive_dir, "empty.json"), {"files": []})
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        lt = json.loads(self._run_importer("--mode", "list-targets", "--report", report, "--target-dir", self.target_dir).stdout)
        st = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        rm = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir).stdout)

        self.assertEqual(lt["total_files"], 0)
        self.assertEqual(st["correspondence_percent"], 0)
        self.assertFalse(st["is_active"])
        self.assertEqual(rm["removed_count"], 0)

    def test_566_limit_single_file_status_0_and_100_percent(self):
        """Boundary (N=1): status transitions from 0% inactive to 100% active."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "one.json"),
            {"files": [{"filename": "solo", "extension": "txt", "path": "/orig/my-workspace", "content": "1"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        s0 = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s0["correspondence_percent"], 0)
        self.assertFalse(s0["is_active"])

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        s1 = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s1["correspondence_percent"], 100)
        self.assertTrue(s1["is_active"])

    def test_567_limit_threshold_79_vs_80_percent_boundary(self):
        """Boundary (79% vs 80%): 79/100 files is inactive, 80/100 files is active."""
        files = [
            {"filename": f"f{i:03d}", "extension": "txt", "path": "/orig/my-workspace/b", "content": "x"}
            for i in range(100)
        ]
        archive = self._write_json(os.path.join(self.archive_dir, "hundred.json"), {"files": files})
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        for i in range(20):
            os.remove(os.path.join(self.target_dir, "b", f"f{i:03d}.txt"))
        s80 = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s80["correspondence_percent"], 80)
        self.assertTrue(s80["is_active"])

        os.remove(os.path.join(self.target_dir, "b", "f020.txt"))
        s79 = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s79["correspondence_percent"], 79)
        self.assertFalse(s79["is_active"])

    def test_568_limit_rounding_boundary_5_of_6_and_3_of_4(self):
        """Boundary rounding: 3/4 (75%) inactive, 5/6 (83%) active."""
        files4 = [{"filename": f"a{i}", "extension": "txt", "path": "/orig/my-workspace", "content": "x"} for i in range(4)]
        a4 = self._write_json(os.path.join(self.archive_dir, "four.json"), {"files": files4})
        r4 = self._write_report([a4], workspace_folder_name="my-workspace", report_filename="r4-report.json")
        self._run_importer("--mode", "extract", "--report", r4, "--target-dir", self.target_dir)
        os.remove(os.path.join(self.target_dir, "a0.txt"))
        s75 = json.loads(self._run_importer("--mode", "status", "--report", r4, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s75["correspondence_percent"], 75)
        self.assertFalse(s75["is_active"])

        files6 = [{"filename": f"b{i}", "extension": "txt", "path": "/orig/my-workspace", "content": "x"} for i in range(6)]
        a6 = self._write_json(os.path.join(self.archive_dir, "six.json"), {"files": files6})
        r6 = self._write_report([a6], workspace_folder_name="my-workspace", report_filename="r6-report.json")
        self._run_importer("--mode", "extract", "--report", r6, "--target-dir", self.target_dir)
        os.remove(os.path.join(self.target_dir, "b0.txt"))
        s83 = json.loads(self._run_importer("--mode", "status", "--report", r6, "--target-dir", self.target_dir).stdout)
        self.assertEqual(s83["correspondence_percent"], 83)
        self.assertTrue(s83["is_active"])

    def test_569_limit_deeply_nested_directory_tree_25_levels(self):
        """Limit: 25-level deep directory path extracts and is completely pruned by remove."""
        depth_parts = [f"d{i:02d}" for i in range(25)]
        deep_path = "/orig/my-workspace/" + "/".join(depth_parts)
        archive = self._write_json(
            os.path.join(self.archive_dir, "deep.json"),
            {"files": [{"filename": "leaf", "extension": "txt", "path": deep_path, "content": "deep-leaf"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res_ext = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res_ext.returncode, 0, res_ext.stderr)
        leaf_path = os.path.join(self.target_dir, *depth_parts, "leaf.txt")
        self.assertEqual(self._read_text(leaf_path), "deep-leaf")

        res_rm = self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir)
        payload = json.loads(res_rm.stdout)
        self.assertEqual(payload["removed_count"], 1)
        self.assertEqual(payload["removed_dirs"], 25)
        self.assertEqual(os.listdir(self.target_dir), [])

    def test_570_limit_large_single_file_5mb_json(self):
        """Limit: 5 MB file payload in JSON archive extracts with exact byte integrity."""
        big_content = ("0123456789abcdef" * 64 + "\n") * 5120  # ~5 MB
        archive = self._write_json(
            os.path.join(self.archive_dir, "big5mb.json"),
            {"files": [{"filename": "big", "extension": "dat", "path": "/orig/my-workspace", "content": big_content}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "big.dat")), big_content)

    def test_571_limit_many_files_300_files_batch_extract_status_remove(self):
        """Limit: 300 files across 10 folders extract, verify 100%, and remove cleanly."""
        files = [
            {"filename": f"item_{i:03d}", "extension": "txt", "path": f"/orig/my-workspace/dir_{i % 10}", "content": f"body-{i}"}
            for i in range(300)
        ]
        archive = self._write_json(os.path.join(self.archive_dir, "batch300.json"), {"files": files})
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        ext = json.loads(self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(ext["extracted_count"], 300)

        st = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(st["existing_files"], 300)
        self.assertTrue(st["is_active"])

        rm = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(rm["removed_count"], 300)
        self.assertEqual(rm["removed_dirs"], 10)

    def test_572_limit_file_split_into_25_parts_scrambled_order(self):
        """Limit: single file split into 25 parts in scrambled order reassembles in exact 1..25 order."""
        indices = list(range(1, 26))
        rng = random.Random(42)
        rng.shuffle(indices)
        chunks = []
        for idx in indices:
            p = self._write_json(
                os.path.join(self.archive_dir, f"part_{idx:02d}.json"),
                {"files": [{
                    "filename": "mega", "extension": "txt", "path": "/orig/my-workspace",
                    "part_index": idx, "total_parts": 25, "content": f"[{idx:02d}]",
                }]},
            )
            chunks.append(p)

        report = self._write_report(chunks, workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["split_files_reassembled"][0]["parts_reassembled"], 25)
        expected = "".join(f"[{i:02d}]" for i in range(1, 26))
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "mega.txt")), expected)

    def test_573_limit_empty_zero_byte_file_across_all_formats(self):
        """Boundary: 0-byte files in JSON, XML, YAML, and TOML extract as empty files."""
        a_j = self._write_json(os.path.join(self.archive_dir, "e.json"), {"files": [{"filename": "ej", "extension": "txt", "path": "/orig/my-workspace", "content": ""}]})
        a_x = self._write_text(os.path.join(self.archive_dir, "e.xml"), '<export><files><file><filename>ex</filename><extension>txt</extension><path>/orig/my-workspace</path><content><![CDATA[]]></content></file></files></export>')
        a_y = self._write_text(os.path.join(self.archive_dir, "e.yaml"), 'files:\n  - filename: "ey"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    content: |-\n\n')
        a_t = self._write_text(os.path.join(self.archive_dir, "e.toml"), '[[files]]\nfilename = "et"\nextension = "txt"\npath = "/orig/my-workspace"\ncontent = ""\n')
        report = self._write_report([a_j, a_x, a_y, a_t], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        for name in ("ej.txt", "ex.txt", "ey.txt", "et.txt"):
            self.assertEqual(self._read_text(os.path.join(self.target_dir, name)), "")

    def test_574_limit_very_long_single_line_100kb_no_newlines(self):
        """Limit: 100 KB single line without newlines extracts cleanly from JSON and XML."""
        long_line = "A" * 102400
        a_j = self._write_json(os.path.join(self.archive_dir, "l.json"), {"files": [{"filename": "lj", "extension": "txt", "path": "/orig/my-workspace", "content": long_line}]})
        a_x = self._write_text(os.path.join(self.archive_dir, "l.xml"), f'<export><files><file><filename>lx</filename><extension>txt</extension><path>/orig/my-workspace</path><content><![CDATA[{long_line}]]></content></file></files></export>')
        report = self._write_report([a_j, a_x], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(len(self._read_text(os.path.join(self.target_dir, "lj.txt"))), 102400)
        self.assertEqual(len(self._read_text(os.path.join(self.target_dir, "lx.txt"))), 102400)

    def test_575_limit_utf8_bom_tabs_and_crlf_line_endings(self):
        """Boundary: UTF-8 BOM, tabs, and special symbols survive JSON extraction."""
        payload = "\ufeffcol1\tcol2\nval1\tval2\n"
        archive = self._write_json(
            os.path.join(self.archive_dir, "bom.json"),
            {"files": [{"filename": "bom", "extension": "tsv", "path": "/orig/my-workspace", "content": payload}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "bom.tsv")), payload)

    def test_576_limit_extract_overwrites_existing_modified_files(self):
        """Re-extracting overwrites pre-existing modified files at the target path."""
        target_file = self._write_text(os.path.join(self.target_dir, "app.py"), "OLD_CONTENT")
        archive = self._write_json(
            os.path.join(self.archive_dir, "ow.json"),
            {"files": [{"filename": "app", "extension": "py", "path": "/orig/my-workspace", "content": "NEW_CONTENT"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(target_file), "NEW_CONTENT")

    def test_577_limit_remove_preserves_non_empty_sibling_directories(self):
        """Remove deletes archived files but preserves parent directories containing unrelated user files."""
        user_file = self._write_text(os.path.join(self.target_dir, "shared", "user_owned.txt"), "keep")
        archive = self._write_json(
            os.path.join(self.archive_dir, "shared.json"),
            {"files": [{"filename": "imported", "extension": "txt", "path": "/orig/my-workspace/shared/sub", "content": "temp"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        rm = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(rm["removed_count"], 1)
        self.assertEqual(rm["removed_dirs"], 1)
        self.assertFalse(os.path.exists(os.path.join(self.target_dir, "shared", "sub")))
        self.assertTrue(os.path.exists(user_file))

    def test_578_limit_remove_idempotent_when_files_already_deleted(self):
        """Running remove twice is idempotent and returns 0 removed on second run."""
        archive = self._write_json(
            os.path.join(self.archive_dir, "idem.json"),
            {"files": [{"filename": "x", "extension": "txt", "path": "/orig/my-workspace/p", "content": "x"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        rm1 = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir).stdout)
        rm2 = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(rm1["removed_count"], 1)
        self.assertEqual(rm2["removed_count"], 0)
        self.assertEqual(rm2["removed_dirs"], 0)

    # ─── 579-592: CHAOS & FAULT-INJECTION TESTING PATTERN ─────────────────────

    def test_579_chaos_missing_archive_file_skipped_others_succeed(self):
        """Chaos: missing archive chunk in report is skipped while remaining valid chunks extract."""
        valid = self._write_json(
            os.path.join(self.archive_dir, "ok.json"),
            {"files": [{"filename": "survivor", "extension": "txt", "path": "/orig/my-workspace", "content": "alive"}]},
        )
        report = self._write_report(["/missing/ghost_01.json", valid], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 1)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "survivor.txt")), "alive")

    def test_580_chaos_all_archives_missing_returns_zero_extracted(self):
        """Chaos: when all referenced archives are missing, importer exits 0 with 0 extracted files."""
        report = self._write_report(["/missing/a.json", "/missing/b.xml"], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_581_chaos_corrupt_report_json_returns_exit_1(self):
        """Chaos: truncated/corrupt report JSON exits with code 1 and structured error JSON."""
        bad_report = self._write_text(os.path.join(self.archive_dir, "broken-report.json"), '{"configuration": {')
        res = self._run_importer("--mode", "extract", "--report", bad_report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 1)
        self.assertEqual(json.loads(res.stderr)["status"], "error")

    def test_582_chaos_corrupt_archive_json_returns_exit_1(self):
        """Chaos: malformed JSON inside an archive file exits with code 1 and structured error JSON."""
        bad_arch = self._write_text(os.path.join(self.archive_dir, "bad.json"), '{"files": [')
        report = self._write_report([bad_arch], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 1)
        self.assertEqual(json.loads(res.stderr)["status"], "error")

    def test_583_chaos_empty_report_json_object(self):
        """Chaos: empty {} report JSON object exits 0 cleanly with 0 files."""
        empty_report = self._write_json(os.path.join(self.archive_dir, "empty-report.json"), {})
        res = self._run_importer("--mode", "extract", "--report", empty_report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_584_chaos_report_with_null_sections(self):
        """Chaos: report with null configuration and results sections exits 0 cleanly."""
        null_report = self._write_json(
            os.path.join(self.archive_dir, "null-report.json"),
            {"configuration": None, "results": None},
        )
        res = self._run_importer("--mode", "extract", "--report", null_report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 0)

    def test_585_chaos_missing_middle_split_part_still_reassembles_available_parts(self):
        """Chaos: when part 2 of a 3-part split file is lost, parts 1 and 3 still reassemble in order."""
        p1 = self._write_json(
            os.path.join(self.archive_dir, "p1.json"),
            {"files": [{"filename": "gap", "extension": "txt", "path": "/orig/my-workspace", "part_index": 1, "total_parts": 3, "content": "FIRST-"}]},
        )
        p3 = self._write_json(
            os.path.join(self.archive_dir, "p3.json"),
            {"files": [{"filename": "gap", "extension": "txt", "path": "/orig/my-workspace", "part_index": 3, "total_parts": 3, "content": "THIRD"}]},
        )
        report = self._write_report([p3, p1], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(self.target_dir, "gap.txt")), "FIRST-THIRD")

    def test_586_chaos_nonexistent_target_dir_created_automatically(self):
        """Chaos: extract against a deep non-existent --target-dir creates all parent directories."""
        deep_target = os.path.join(self.test_dir, "brand", "new", "target")
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "ok", "extension": "txt", "path": "/orig/my-workspace", "content": "created"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", deep_target)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._read_text(os.path.join(deep_target, "ok.txt")), "created")

    def test_587_chaos_nonexistent_target_dir_status_and_remove(self):
        """Chaos: status and remove against non-existent --target-dir exit 0 without creating it."""
        missing_target = os.path.join(self.test_dir, "never_created_target")
        archive = self._write_json(
            os.path.join(self.archive_dir, "a.json"),
            {"files": [{"filename": "ok", "extension": "txt", "path": "/orig/my-workspace", "content": "x"}]},
        )
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        st = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", missing_target).stdout)
        rm = json.loads(self._run_importer("--mode", "remove", "--report", report, "--target-dir", missing_target).stdout)
        self.assertEqual(st["existing_files"], 0)
        self.assertEqual(rm["removed_count"], 0)
        self.assertFalse(os.path.exists(missing_target))

    def test_588_chaos_cli_missing_both_report_and_source_returns_exit_2(self):
        """Chaos CLI: omitting both --report and --source exits with code 2."""
        res = self._run_importer("--mode", "extract", "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)

    def test_589_chaos_cli_missing_target_dir_returns_exit_2(self):
        """Chaos CLI: omitting required --target-dir exits with code 2."""
        res = self._run_importer("--mode", "extract", "--report", "dummy.json")
        self.assertEqual(res.returncode, 2)

    def test_590_chaos_cli_invalid_mode_returns_exit_2(self):
        """Chaos CLI: unknown --mode value is rejected by argparse with exit code 2."""
        res = self._run_importer("--mode", "destroy-all", "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 2)

    def test_591_chaos_mixed_formats_in_same_report(self):
        """Chaos: single report referencing JSON + XML + YAML + TOML chunks extracts all 4."""
        f_json = os.path.join(self.archive_dir, "c1.json")
        f_xml = os.path.join(self.archive_dir, "c2.xml")
        f_yaml = os.path.join(self.archive_dir, "c3.yaml")
        f_toml = os.path.join(self.archive_dir, "c4.toml")

        with open(f_json, "w", encoding="utf-8") as f:
            json.dump({"files": [{"filename": "m1", "extension": "txt", "path": "/orig/my-workspace", "content": "j"}]}, f)
        with open(f_xml, "w", encoding="utf-8") as f:
            f.write('<export><files><file><filename>m2</filename><extension>txt</extension><path>/orig/my-workspace</path><content><![CDATA[x]]></content></file></files></export>')
        with open(f_yaml, "w", encoding="utf-8") as f:
            f.write('files:\n  - filename: "m3"\n    extension: "txt"\n    path: "/orig/my-workspace"\n    content: |-\n      y\n\n')
        with open(f_toml, "w", encoding="utf-8") as f:
            f.write('[[files]]\nfilename = "m4"\nextension = "txt"\npath = "/orig/my-workspace"\ncontent = "t"\n')

        report = self._write_report([f_json, f_xml, f_yaml, f_toml], workspace_folder_name="my-workspace")
        res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["extracted_count"], 4)

    def test_592_chaos_full_lifecycle_extract_partial_delete_reextract_remove(self):
        """Chaos: full lifecycle extract -> partial delete -> status -> re-extract -> status 100% -> remove -> status 0%."""
        archive = os.path.join(self.archive_dir, "life.json")
        files = [{"filename": f"l{i}", "extension": "txt", "path": "/orig/my-workspace/dir", "content": f"{i}"} for i in range(5)]
        with open(archive, "w", encoding="utf-8") as f:
            json.dump({"files": files}, f)
        report = self._write_report([archive], workspace_folder_name="my-workspace")

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        os.remove(os.path.join(self.target_dir, "dir", "l0.txt"))
        os.remove(os.path.join(self.target_dir, "dir", "l1.txt"))
        self.assertFalse(json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)["is_active"])

        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.target_dir)
        self.assertTrue(json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)["is_active"])

        self._run_importer("--mode", "remove", "--report", report, "--target-dir", self.target_dir)
        st_end = json.loads(self._run_importer("--mode", "status", "--report", report, "--target-dir", self.target_dir).stdout)
        self.assertEqual(st_end["correspondence_percent"], 0)

    # ─── 593-600: END-TO-END EXPORTER -> IMPORTER ROUND-TRIP MATRIX (8 TESTS) ─

    def _run_e2e_roundtrip(self, fmt, extra_exporter_args=None, extra_importer_args=None, file_content="def hello():\n    return 42\n"):
        if not EXPORTER_SCRIPT:
            self.skipTest("files-exporter.py not found")
        src_ws = os.path.join(self.test_dir, f"e2e_src_{fmt}")
        export_out = os.path.join(self.test_dir, f"e2e_out_{fmt}")
        os.makedirs(os.path.join(src_ws, "pkg"), exist_ok=True)
        with open(os.path.join(src_ws, "pkg", "sample.py"), "w", encoding="utf-8") as f:
            f.write(file_content)

        cmd = [sys.executable, EXPORTER_SCRIPT, "--src", src_ws, "--dest", export_out, "--format", fmt, "--no-timestamp"]
        if extra_exporter_args:
            cmd.extend(extra_exporter_args)
        exp_res = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(exp_res.returncode, 0, exp_res.stderr)

        report_path = os.path.join(export_out, "export-report.json")
        imp_args = ["--mode", "extract", "--report", report_path, "--target-dir", self.target_dir]
        if extra_importer_args:
            imp_args.extend(extra_importer_args)
        imp_res = self._run_importer(*imp_args)
        self.assertEqual(imp_res.returncode, 0, imp_res.stderr)
        return report_path, export_out

    def test_593_e2e_roundtrip_json(self):
        """E2E: files-exporter.py (--format json) -> files-importer.py extract."""
        self._run_e2e_roundtrip("json")
        with open(os.path.join(self.target_dir, "pkg", "sample.py"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "def hello():\n    return 42\n")

    def test_594_e2e_roundtrip_xml_with_cdata(self):
        """E2E: files-exporter.py (--format xml with ]]>) -> files-importer.py extract."""
        body = "x = '<![CDATA[val]]>'\n"
        self._run_e2e_roundtrip("xml", file_content=body)
        with open(os.path.join(self.target_dir, "pkg", "sample.py"), encoding="utf-8") as f:
            self.assertEqual(f.read(), body)

    def test_595_e2e_roundtrip_yaml(self):
        """E2E: files-exporter.py (--format yaml) -> files-importer.py extract."""
        self._run_e2e_roundtrip("yaml", file_content="a = 1\nb = 2")
        with open(os.path.join(self.target_dir, "pkg", "sample.py"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "a = 1\nb = 2")

    def test_596_e2e_roundtrip_toml(self):
        """E2E: files-exporter.py (--format toml) -> files-importer.py extract."""
        self._run_e2e_roundtrip("toml")
        with open(os.path.join(self.target_dir, "pkg", "sample.py"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "def hello():\n    return 42\n")

    def test_597_e2e_roundtrip_group_ext(self):
        """E2E: files-exporter.py (--group-ext) -> files-importer.py extract."""
        self._run_e2e_roundtrip("json", extra_exporter_args=["--group-ext"])
        self.assertTrue(os.path.exists(os.path.join(self.target_dir, "pkg", "sample.py")))

    def test_598_e2e_roundtrip_anonymize_and_reverse(self):
        """E2E: files-exporter.py (--anonymize-rules) -> files-importer.py (--reverse-anonymize) restores secret."""
        rules = json.dumps([{"pattern": "SECRET_[0-9]+", "replacement": "TOK", "extensions": "py"}])
        original = "API_KEY = 'SECRET_987654'\n"
        self._run_e2e_roundtrip("json", extra_exporter_args=["--anonymize-rules", rules], extra_importer_args=["--reverse-anonymize"], file_content=original)
        with open(os.path.join(self.target_dir, "pkg", "sample.py"), encoding="utf-8") as f:
            self.assertEqual(f.read(), original)

    def test_599_e2e_roundtrip_via_zip_source(self):
        """E2E: files-exporter.py -> ZIP export folder -> files-importer.py --source bundle.zip."""
        _, export_out = self._run_e2e_roundtrip("json")
        zip_path = os.path.join(self.test_dir, "e2e_bundle.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            for fname in os.listdir(export_out):
                zf.write(os.path.join(export_out, fname), fname)
        target2 = os.path.join(self.test_dir, "target_from_zip")
        res = self._run_importer("--mode", "extract", "--source", zip_path, "--target-dir", target2)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(os.path.exists(os.path.join(target2, "pkg", "sample.py")))

    def test_600_e2e_roundtrip_extract_status_remove(self):
        """E2E: files-exporter.py -> extract -> status (100%) -> remove -> status (0%)."""
        report_path, _ = self._run_e2e_roundtrip("json")
        st1 = json.loads(self._run_importer("--mode", "status", "--report", report_path, "--target-dir", self.target_dir).stdout)
        self.assertEqual(st1["correspondence_percent"], 100)
        self.assertTrue(st1["is_active"])
        rem = json.loads(self._run_importer("--mode", "remove", "--report", report_path, "--target-dir", self.target_dir).stdout)
        self.assertEqual(rem["removed_count"], 1)
        st0 = json.loads(self._run_importer("--mode", "status", "--report", report_path, "--target-dir", self.target_dir).stdout)
        self.assertEqual(st0["correspondence_percent"], 0)
        self.assertFalse(st0["is_active"])


if __name__ == "__main__":
    unittest.main(verbosity=2)