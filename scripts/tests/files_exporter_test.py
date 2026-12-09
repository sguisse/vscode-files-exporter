#!/usr/bin/env python3
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

# ─── Dynamic Script Locator ───────────────────────────────────────────────────
# Automatically locates files-exporter.py by traversing up from scripts/tests/
current_dir = os.path.dirname(os.path.abspath(__file__))
SCRIPT_NAME = "files-exporter.py"
SCRIPT_PATH = None

while current_dir and current_dir != os.path.dirname(current_dir):
    candidate = os.path.join(current_dir, SCRIPT_NAME)
    if os.path.exists(candidate):
        SCRIPT_PATH = candidate
        break
    current_dir = os.path.dirname(current_dir)

if not SCRIPT_PATH:
    fallback = os.path.join(os.getcwd(), SCRIPT_NAME)
    if os.path.exists(fallback):
        SCRIPT_PATH = fallback
    else:
        print(f"🚨 CRITICAL: Cannot locate '{SCRIPT_NAME}' in the directory tree.", file=sys.stderr)
        sys.exit(1)


FILE_DESCRIPTIONS = {
    "src/main.py": "standard Python source",
    "src/utils/helper.py": "nested Python utility",
    "src/app.js": "standard JavaScript source",
    "src/Dockerfile": "extensionless file",
    "src/cdata_edge.xml": "XML containing ']]>' CDATA sequence",
    "src/node_modules/ignore_me.js": "excluded by default --exc-paths",
    "src/.git/config": "excluded by default --exc-paths",
    "src/debug.log": "excluded by default --exc-ext",
    "src/logo.png": "excluded by default --exc-ext",
    "src/large.txt": "oversized (~58.6 KB > 50 KB default --max-file)",
    "extra_src/service.py": "secondary source directory file",
}


def build_ascii_workspace_tree(root_dir):
    """Render an ASCII directory tree of the test workspace with file sizes and roles."""
    lines = ["<TEST_WORKSPACE>/"]

    def _walk(current_path, prefix=""):
        entries = sorted(
            os.listdir(current_path),
            key=lambda name: (not os.path.isdir(os.path.join(current_path, name)), name.lower()),
        )
        for idx, name in enumerate(entries):
            full_path = os.path.join(current_path, name)
            rel_path = os.path.relpath(full_path, root_dir).replace("\\", "/")
            is_last = idx == len(entries) - 1
            connector = "└── " if is_last else "├── "
            child_prefix = prefix + ("    " if is_last else "│   ")

            if os.path.isdir(full_path):
                lines.append(f"{prefix}{connector}{name}/")
                _walk(full_path, child_prefix)
            else:
                size_bytes = os.path.getsize(full_path)
                size_label = f"{size_bytes / 1024:.1f} KB" if size_bytes >= 1024 else f"{size_bytes} B"
                note = FILE_DESCRIPTIONS.get(rel_path, "")
                note_suffix = f"  <- [{note}]" if note else ""
                lines.append(f"{prefix}{connector}{name} ({size_label}){note_suffix}")

    _walk(root_dir)
    return "\n".join(lines)


class TestOriginalFilesExporter(unittest.TestCase):
    @classmethod
    def _populate_workspace(cls, root_dir):
        """Populate a workspace directory with all fixture files needed for testing."""
        src_dir = os.path.join(root_dir, "src")
        extra_src_dir = os.path.join(root_dir, "extra_src")
        os.makedirs(src_dir, exist_ok=True)
        os.makedirs(extra_src_dir, exist_ok=True)

        def write_rel(base, rel_path, content):
            full_path = os.path.join(base, rel_path)
            os.makedirs(os.path.dirname(full_path), exist_ok=True)
            with open(full_path, "w", encoding="utf-8") as f:
                f.write(content)

        # Standard allowed source files
        write_rel(src_dir, "main.py", "def greet():\n    return 'hello world'\n")
        write_rel(src_dir, "utils/helper.py", "VALUE = 42\n")
        write_rel(src_dir, "app.js", "console.log('init');\n")
        write_rel(src_dir, "Dockerfile", "FROM python:3.11-slim\n")

        # File containing XML CDATA terminator sequence ']]>'
        write_rel(src_dir, "cdata_edge.xml", "<root><![CDATA[nested]]></root>\n")

        # Default excluded paths (.git, node_modules)
        write_rel(src_dir, "node_modules/ignore_me.js", "module.exports = {};\n")
        write_rel(src_dir, ".git/config", "[core]\n\trepositoryformatversion = 0\n")

        # Default excluded extensions (.log, .png)
        write_rel(src_dir, "debug.log", "2026-01-01 INFO boot\n")
        write_rel(src_dir, "logo.png", "fake-binary-header\n")

        # Oversized file (> 50KB default --max-file)
        write_rel(src_dir, "large.txt", "x" * 60000)

        # Secondary source directory file
        write_rel(extra_src_dir, "service.py", "class Service:\n    pass\n")

        return src_dir, extra_src_dir

    @classmethod
    def setUpClass(cls):
        """Print the ASCII tree of the test fixture folder structure once before tests run."""
        preview_dir = tempfile.mkdtemp()
        try:
            cls._populate_workspace(preview_dir)
            tree_ascii = build_ascii_workspace_tree(preview_dir)
        finally:
            shutil.rmtree(preview_dir)

        banner = (
            f"\n{'=' * 96}\n"
            f"📁 TEST WORKSPACE FOLDER & FILE STRUCTURE (Fixture Blueprint)\n"
            f"{'=' * 96}\n"
            f"{tree_ascii}\n"
            f"{'=' * 96}\n"
        )
        print(banner, file=sys.stderr, flush=True)

    def setUp(self):
        """Create an isolated workspace (temporary or kept) and print a test header banner."""
        keep_workspace = os.environ.get("KEEP_TEST_WORKSPACE") == "1"

        if keep_workspace:
            # Map workspace inside tests_workspace/<test_name>
            workspace_root = os.environ.get("TEST_WORKSPACE_DIR", os.path.join(os.path.dirname(__file__), "tests_workspace"))
            self.test_dir = os.path.join(workspace_root, self._testMethodName)
            if os.path.exists(self.test_dir):
                shutil.rmtree(self.test_dir)
            os.makedirs(self.test_dir)
        else:
            # Standard tempfile deletion workflow
            self.test_dir = tempfile.mkdtemp()

        self.src_dir, self.extra_src_dir = self._populate_workspace(self.test_dir)
        self.dest_dir = os.path.join(self.test_dir, "out")
        self._run_counter = 0

        doc = (self._testMethodDoc or "").strip()
        header = (
            f"\n{'=' * 96}\n"
            f"🧪 TEST: {self._testMethodName}\n"
            f"   {doc}\n"
            f"{'-' * 96}"
        )
        print(header, file=sys.stderr, flush=True)

    def tearDown(self):
        """Clean up the workspace (unless KEEP_TEST_WORKSPACE is active) and print a closing line."""
        if os.environ.get("KEEP_TEST_WORKSPACE") != "1":
            shutil.rmtree(self.test_dir)
        print(f"{'=' * 96}", file=sys.stderr, flush=True)

    def _sanitize_display_path(self, value):
        return (
            value.replace(self.src_dir, "<TEST_WORKSPACE>/src")
            .replace(self.extra_src_dir, "<TEST_WORKSPACE>/extra_src")
            .replace(self.dest_dir, "<TEST_WORKSPACE>/out")
            .replace(self.test_dir, "<TEST_WORKSPACE>")
        )

    def _print_test_configuration(self, args):
        """Print the CLI configuration used for the current script invocation."""
        self._run_counter += 1
        sanitized_args = [self._sanitize_display_path(a) for a in args]

        parsed_entries = []
        idx = 0
        while idx < len(sanitized_args):
            token = sanitized_args[idx]
            if token.startswith("--"):
                values = []
                idx += 1
                while idx < len(sanitized_args) and not sanitized_args[idx].startswith("--"):
                    values.append(sanitized_args[idx])
                    idx += 1
                parsed_entries.append((token, " ".join(values) if values else "True (flag)"))
            else:
                parsed_entries.append(("arg", token))
                idx += 1

        lines = [
            f"⚙️  CONFIGURATION USED (Run #{self._run_counter}):",
            f"   Command : python3 {SCRIPT_NAME} {' '.join(sanitized_args) if sanitized_args else '(defaults)'}",
        ]
        if parsed_entries:
            lines.append("   Options :")
            for flag, val in parsed_entries:
                lines.append(f"     {flag:<18}: {val}")
        lines.append("-" * 96)
        print("\n".join(lines), file=sys.stderr, flush=True)

    def _run_script(self, *args, cwd=None):
        self._print_test_configuration(args)
        cmd = [sys.executable, SCRIPT_PATH] + list(args)
        return subprocess.run(cmd, capture_output=True, text=True, cwd=cwd)

    def _get_report(self, base_filename="export"):
        reports = glob.glob(os.path.join(self.dest_dir, f"{base_filename}-*-report.json"))
        self.assertEqual(len(reports), 1, f"Expected 1 report JSON, found {reports}")
        with open(reports[0], "r", encoding="utf-8") as f:
            return json.load(f)

    # ─── 1–8: CORE WORKFLOW, FORMATS, CHUNKING, GROUPING & MODES ─────────────

    def test_101_standard_export_defaults(self):
        """Test default YAML export, default path/ext exclusions, report JSON, and stdout timestamp."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir)
        self.assertEqual(res.returncode, 0, res.stderr)

        # Last non-empty stdout line must be the export TIMESTAMP
        stdout_lines = [l.strip() for l in res.stdout.strip().splitlines() if l.strip()]
        timestamp = stdout_lines[-1]
        self.assertRegex(timestamp, r"^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$")

        yaml_files = glob.glob(os.path.join(self.dest_dir, f"export-{timestamp}_01.yaml"))
        self.assertEqual(len(yaml_files), 1)
        with open(yaml_files[0], "r", encoding="utf-8") as f:
            content = f.read()
            self.assertIn("main", content)
            self.assertIn("app", content)
            self.assertNotIn("ignore_me", content)
            self.assertNotIn("debug.log", content)
            self.assertNotIn("logo.png", content)

        report = self._get_report()
        self.assertEqual(report["configuration"]["format"], "yaml")
        self.assertEqual(report["results"]["summary"]["total_size_rejected"], 1)

    def test_102_json_format_and_tree_view(self):
        """Test --format json and --tree-view manifest generation and embedding."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--tree-view"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        json_exports = glob.glob(os.path.join(self.dest_dir, "export-*_01.json"))
        tree_files = glob.glob(os.path.join(self.dest_dir, "export-*-exported-tree.json"))
        self.assertEqual(len(json_exports), 1)
        self.assertEqual(len(tree_files), 1)

        with open(json_exports[0], "r", encoding="utf-8") as f:
            exported_data = json.load(f)
        self.assertIn("files", exported_data)
        self.assertIn("main", [entry["filename"] for entry in exported_data["files"]])

        report = self._get_report()
        self.assertIn("tree_manifest", report["results"])
        self.assertEqual(report["results"]["tree_manifest"]["root"]["type"], "directory")

    def test_103_max_file_size_limit(self):
        """Test --max-file threshold and min/max rejected byte bounds in report."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir, "--max-file", "10"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        report = self._get_report()
        txt_metrics = report["results"]["metrics_per_extension"]["txt"]
        self.assertEqual(txt_metrics["size_rejected"]["count"], 1)
        self.assertNotEqual(txt_metrics["size_rejected"]["min"], "0KB")
        self.assertNotEqual(txt_metrics["size_rejected"]["max"], "0KB")

    def test_104_chunking_max_chunk(self):
        """Test --max-chunk rotates output into sequential _01, _02, ... files."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir, "--max-chunk", "0.05"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_*.yaml")))
        self.assertGreater(len(chunks), 1)
        report = self._get_report()
        self.assertEqual(report["results"]["summary"]["chunks_generated"], len(chunks))

    def test_105_group_by_extension(self):
        """Test --group-ext partitions output streams by file extension."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir, "--group-ext"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        py_chunks = glob.glob(os.path.join(self.dest_dir, "export-*_py_01.yaml"))
        js_chunks = glob.glob(os.path.join(self.dest_dir, "export-*_js_01.yaml"))
        self.assertEqual(len(py_chunks), 1)
        self.assertEqual(len(js_chunks), 1)

    def test_106_filter_check_mode_match_and_reject(self):
        """Test --mode filter-check with --paths-to-check (exit 0 on all match, exit 1 on any reject)."""
        good_path = os.path.join(self.src_dir, "main.py")
        bad_path = os.path.join(self.src_dir, "node_modules", "ignore_me.js")

        # Mixed match + reject -> exit code 1, no destination directory created
        res_mixed = self._run_script(
            "--mode", "filter-check",
            "--dest", self.dest_dir,
            "--paths-to-check", good_path, bad_path
        )
        self.assertEqual(res_mixed.returncode, 1)
        self.assertIn(f"[MATCH] -> {good_path}", res_mixed.stdout)
        self.assertIn(f"[REJECTED] -> {bad_path}", res_mixed.stdout)
        self.assertFalse(os.path.exists(self.dest_dir))

        # All match -> exit code 0
        res_ok = self._run_script(
            "--mode", "filter-check",
            "--paths-to-check", good_path
        )
        self.assertEqual(res_ok.returncode, 0)

    def test_107_paths_export_mode(self):
        """Test --mode paths-export bypasses path/ext regexes while keeping --max-file."""
        ignored_js = os.path.join(self.src_dir, "node_modules", "ignore_me.js")
        ignored_log = os.path.join(self.src_dir, "debug.log")
        oversized_txt = os.path.join(self.src_dir, "large.txt")

        res = self._run_script(
            "--mode", "paths-export",
            "--src", ignored_js, ignored_log, oversized_txt,
            "--dest", self.dest_dir,
            "--max-file", "50"
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("ALL REGEX FILTERS BYPASSED", res.stdout)

        yaml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.yaml"))[0]
        with open(yaml_file, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("module.exports = {};", content)
        self.assertIn("2026-01-01 INFO boot", content)

        # Size limit must still reject large.txt
        report = self._get_report()
        self.assertEqual(report["results"]["summary"]["total_size_rejected"], 1)

    def test_source_directory_exclusion_and_paths_export(self):
        source = os.path.join(self.src_dir, "node_modules")
        res = self._run_script("--src", source, "--dest", self.dest_dir, "--tree-view")
        self.assertEqual(res.returncode, 0, res.stderr)
        report = self._get_report()
        self.assertEqual(report["results"]["summary"]["total_exported"], 0)
        root = report["results"]["excluded_tree_manifest"]["root"]
        self.assertEqual((root["absolute_path"], root["type"], root["reason"]), (source, "directory", "filter"))
        self.assertEqual(root["children"], {})

        self.dest_dir = os.path.join(self.test_dir, "bypass")
        res = self._run_script("--mode", "paths-export", "--src", source, "--dest", self.dest_dir)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self._get_report()["results"]["summary"]["total_exported"], 1)

    def test_direct_file_filters_use_absolute_paths(self):
        source = os.path.join(self.src_dir, "main.py")
        absolute_pattern = "^" + re.escape(source.replace("\\", "/")) + "$"
        cases = [
            ("exc-paths", source, ("--exc-paths", absolute_pattern), False),
            ("exc-ext", source, ("--exc-ext", r".*\.py$"), False),
            ("inc-paths", source, ("--inc-paths", r".*/other/.*"), False),
            ("inc-ext", source, ("--inc-ext", r".*\.js$"), False),
            ("allowed", source, ("--inc-paths", absolute_pattern, "--inc-ext", r".*\.py$"), True),
            ("oversized-excluded", os.path.join(self.src_dir, "large.txt"), ("--exc-ext", r".*\.txt$"), False),
        ]
        for name, file_path, filters, allowed in cases:
            with self.subTest(name=name):
                self.dest_dir = os.path.join(self.test_dir, "out-" + name)
                res = self._run_script("--src", file_path, "--dest", self.dest_dir, "--tree-view", *filters)
                self.assertEqual(res.returncode, 0, res.stderr)
                results = self._get_report()["results"]
                self.assertEqual(results["summary"]["total_exported"], int(allowed))
                self.assertEqual(results["summary"]["total_regex_excluded"], int(not allowed))
                if not allowed:
                    root = results["excluded_tree_manifest"]["root"]
                    entry = root["children"][os.path.basename(file_path)]
                    self.assertEqual((entry["absolute_path"], entry["type"], entry["reason"]), (file_path, "file", "filter"))

    def test_source_exclusion_warning_uses_normalized_absolute_paths(self):
        manager = os.path.abspath(os.path.join(current_dir, "..", "src", "webview", "js", "services", "source-paths-manager.js"))
        js = r"""
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const source = fs.readFileSync(process.argv[1], 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export const SourcePathsManager', 'const SourcePathsManager');
const elements = {
    pathExcludedWarning: { hidden: true, innerHTML: '' },
    pathList: { value: '' },
    excPaths: { value: '.*/node_modules/.*' },
    useGitignore: { checked: false }
};
const context = {
    document: { getElementById: id => elements[id] },
    state: { defaultSettings: { src: '/workspace' }, osHome: '/home/user' },
    escapeHtml: value => value
};
const manager = vm.runInNewContext(source + '\nSourcePathsManager;', context);
const run = () => manager.refreshExcludedWarning();
for (const path of ['node_modules', '/workspace/src/../node_modules', '~/node_modules']) {
    elements.pathList.value = path;
    run();
    assert.strictEqual(elements.pathExcludedWarning.hidden, false);
    assert.match(elements.pathExcludedWarning.innerHTML, /will be excluded from the export/);
}
elements.pathList.value = '/workspace/node_modules/../src';
run();
assert.strictEqual(elements.pathExcludedWarning.hidden, true);
"""
        res = subprocess.run(["node", "-e", js, manager], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_108_custom_inc_and_exc_filters(self):
        """Test --inc-paths, --exc-paths, --inc-ext, and --exc-ext together."""
        res = self._run_script(
            "--src", self.src_dir,
            "--dest", self.dest_dir,
            "--inc-paths", ".*/utils/.*",
            "--inc-ext", ".*\\.py$",
            "--exc-ext", ".*\\.log$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        yaml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.yaml"))[0]
        with open(yaml_file, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("VALUE = 42", content)
        self.assertNotIn("greet", content)
        self.assertNotIn("console.log", content)

    # ─── 9–18: REMAINING CLI ARGUMENTS & EDGE CASES ───────────────────────────

    def test_109_xml_format_and_cdata_escaping(self):
        """Test --format xml produces valid XML and escapes ']]>' inside CDATA blocks."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--inc-ext", ".*\\.xml$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        xml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.xml"))[0]
        tree = ET.parse(xml_file)
        root = tree.getroot()
        file_nodes = root.findall("./files/file")
        self.assertEqual(len(file_nodes), 1)
        self.assertEqual(file_nodes[0].find("filename").text, "cdata_edge")
        self.assertIn("<![CDATA[nested]]>", file_nodes[0].find("content").text)

    def test_110_toml_and_yml_formats(self):
        """Test --format toml and --format yml serialization."""
        # TOML
        res_toml = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--base-filename", "out_toml", "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(res_toml.returncode, 0, res_toml.stderr)
        toml_file = glob.glob(os.path.join(self.dest_dir, "out_toml-*_01.toml"))[0]
        with open(toml_file, "r", encoding="utf-8") as f:
            toml_text = f.read()
        self.assertIn("[[files]]", toml_text)
        self.assertIn('extension = "py"', toml_text)

        # YML alias
        res_yml = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "yml", "--base-filename", "out_yml", "--inc-ext", ".*\\.js$"
        )
        self.assertEqual(res_yml.returncode, 0, res_yml.stderr)
        yml_file = glob.glob(os.path.join(self.dest_dir, "out_yml-*_01.yml"))[0]
        with open(yml_file, "r", encoding="utf-8") as f:
            self.assertTrue(f.read().startswith("files:\n"))

    def test_111_txt_format(self):
        """Test --format txt delimiter layout (162 '=' banner, '--->', '<---')."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--inc-ext", ".*\\.js$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        txt_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.txt"))[0]
        with open(txt_file, "r", encoding="utf-8") as f:
            txt_content = f.read()
        self.assertIn("=" * 162, txt_content)
        self.assertIn("./app.js\n--->\n\nconsole.log('init');\n\n<---", txt_content)

    def test_112_base_filename_and_invalid_filename_validation(self):
        """Test --base-filename custom naming and exit code 2 on invalid filesystem names."""
        res_ok = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "custom_bundle"
        )
        self.assertEqual(res_ok.returncode, 0, res_ok.stderr)
        self.assertEqual(len(glob.glob(os.path.join(self.dest_dir, "custom_bundle-*_01.yaml"))), 1)
        self.assertEqual(len(glob.glob(os.path.join(self.dest_dir, "custom_bundle-*-report.json"))), 1)

        # Invalid characters / path traversal names must exit with code 2
        for bad_name in ["..", "bad:name", "trailing."]:
            res_bad = self._run_script(
                "--src", self.src_dir, "--dest", self.dest_dir,
                "--base-filename", bad_name
            )
            self.assertEqual(res_bad.returncode, 2, f"Expected exit 2 for base-filename '{bad_name}'")

    def test_113_log_file_and_log_console_arguments(self):
        """Test --log-file writes timestamped UTC log file and --log-console outputs banners."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--log-file", "--log-console"
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertIn("SCAN & EXPORT REPORT", res.stdout)

        log_files = glob.glob(os.path.join(self.dest_dir, "export-*.log"))
        self.assertEqual(len(log_files), 1)
        with open(log_files[0], "r", encoding="utf-8") as f:
            log_text = f.read()
        self.assertIn("Starting export", log_text)
        self.assertIn("Export complete!", log_text)

    def test_114_multiple_src_paths_and_delimiters(self):
        """Test --src with multiple space-separated args, comma/semicolon strings, and direct file paths."""
        single_file = os.path.join(self.extra_src_dir, "service.py")
        delimited_src = f"{os.path.join(self.src_dir, 'utils')};{single_file}"

        res = self._run_script(
            "--src", delimited_src,
            "--dest", self.dest_dir
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        yaml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.yaml"))[0]
        with open(yaml_file, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("VALUE = 42", content)
        self.assertIn("class Service:", content)

    def test_115_show_help_argument(self):
        """Test --show-help prints manual and exits 0 without creating output directories."""
        uncreated_dest = os.path.join(self.test_dir, "never_created")
        res = self._run_script("--show-help", "--dest", uncreated_dest)
        self.assertEqual(res.returncode, 0)
        self.assertIn("FILE EXPORTER SCRIPT - HELP & REFERENCE MANUAL", res.stdout)
        self.assertFalse(os.path.exists(uncreated_dest))

    def test_116_invalid_regex_and_empty_filter_check_errors(self):
        """Test exit code 2 on malformed regex patterns and missing --paths-to-check."""
        res_bad_regex = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-ext", "[unclosed_regex"
        )
        self.assertEqual(res_bad_regex.returncode, 2)
        self.assertIn("Invalid regex in INCLUDE_FILE_EXTENSIONS", res_bad_regex.stdout)

        res_empty_check = self._run_script("--mode", "filter-check")
        self.assertEqual(res_empty_check.returncode, 2)
        self.assertIn("No paths provided to check", res_empty_check.stderr)

    def test_117_extensionless_files_handling(self):
        """Test extensionless files (e.g., Dockerfile) are exported and tracked under '' extension."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*Dockerfile$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("No Extension", res.stdout)

        report = self._get_report()
        self.assertIn("", report["results"]["metrics_per_extension"])
        self.assertEqual(report["results"]["metrics_per_extension"][""]["exported"], 1)

    def test_118_combined_group_ext_and_max_chunk(self):
        """Test combining --group-ext and --max-chunk produces independent per-extension chunk sequences."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--group-ext", "--max-chunk", "0.05", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        py_chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_py_*.yaml")))
        js_chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_js_*.yaml")))
        self.assertGreaterEqual(len(py_chunks), 2)
        self.assertEqual(len(js_chunks), 1)

    # ─── 19–28: COMBINATION TESTS ─────────────────────────────────────────────

    def test_119_exc_paths_with_inc_ext_and_log_console(self):
        """Combination: custom --exc-paths with --inc-ext and --log-console."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-paths", ".*/utils/.*",
            "--inc-ext", ".*\\.py$",
            "--log-console"
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)

        yaml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.yaml"))[0]
        with open(yaml_file, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("greet", content)
        self.assertNotIn("VALUE = 42", content)
        self.assertNotIn("console.log", content)

    def test_120_txt_format_with_group_ext_and_inc_ext(self):
        """Combination: --format txt with --group-ext and --inc-ext."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        py_files = glob.glob(os.path.join(self.dest_dir, "export-*_py_01.txt"))
        js_files = glob.glob(os.path.join(self.dest_dir, "export-*_js_01.txt"))
        self.assertEqual(len(py_files), 1)
        self.assertEqual(len(js_files), 1)
        with open(py_files[0], "r", encoding="utf-8") as f:
            self.assertIn("def greet():", f.read())
        with open(js_files[0], "r", encoding="utf-8") as f:
            self.assertIn("console.log('init');", f.read())

    def test_121_json_format_with_max_chunk(self):
        """Combination: --format json with --max-chunk produces sequential JSON chunks."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--max-chunk", "0.05"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].json")))
        self.assertGreater(len(chunks), 1)
        for chunk in chunks:
            with open(chunk, "r", encoding="utf-8") as f:
                self.assertIn("files", json.load(f))

        report = self._get_report()
        self.assertEqual(report["results"]["summary"]["chunks_generated"], len(chunks))

    def test_122_tree_view_with_group_ext(self):
        """Combination: --tree-view with --group-ext emits one manifest plus per-extension streams."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--tree-view", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        tree_files = glob.glob(os.path.join(self.dest_dir, "export-*-exported-tree.json"))
        self.assertEqual(len(tree_files), 1)
        self.assertEqual(len(glob.glob(os.path.join(self.dest_dir, "export-*_py_01.yaml"))), 1)
        self.assertEqual(len(glob.glob(os.path.join(self.dest_dir, "export-*_js_01.yaml"))), 1)

        report = self._get_report()
        self.assertIn("tree_manifest", report["results"])

    def test_123_paths_export_mode_with_format_json(self):
        """Combination: --mode paths-export with --format json bypasses filters for explicit paths."""
        ignored_js = os.path.join(self.src_dir, "node_modules", "ignore_me.js")
        ignored_log = os.path.join(self.src_dir, "debug.log")

        res = self._run_script(
            "--mode", "paths-export",
            "--format", "json",
            "--src", ignored_js, ignored_log,
            "--dest", self.dest_dir
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("ALL REGEX FILTERS BYPASSED", res.stdout)

        json_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.json"))[0]
        with open(json_file, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("module.exports = {};", content)
        self.assertIn("2026-01-01 INFO boot", content)

    def test_124_max_file_with_max_chunk(self):
        """Combination: --max-file rejection counts are preserved when --max-chunk is active."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--max-file", "10", "--max-chunk", "0.05"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        report = self._get_report()
        self.assertEqual(report["results"]["summary"]["total_size_rejected"], 1)
        self.assertEqual(report["results"]["metrics_per_extension"]["txt"]["size_rejected"]["count"], 1)

    def test_125_base_filename_with_format_xml_and_log_file(self):
        """Combination: --base-filename with --format xml and --log-file names every artifact consistently."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "bundle", "--format", "xml",
            "--inc-ext", ".*\\.xml$", "--log-file"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        xml_files = glob.glob(os.path.join(self.dest_dir, "bundle-*_01.xml"))
        self.assertEqual(len(xml_files), 1)
        root = ET.parse(xml_files[0]).getroot()
        self.assertEqual(len(root.findall("./files/file")), 1)

        self.assertEqual(len(glob.glob(os.path.join(self.dest_dir, "bundle-*.log"))), 1)
        self.assertEqual(self._get_report("bundle")["configuration"]["format"], "xml")

    def test_126_inc_paths_with_exc_ext_and_format_toml(self):
        """Combination: --inc-paths with --exc-ext and --format toml."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml",
            "--inc-paths", ".*\\.(py|js)$",
            "--exc-ext", ".*\\.py$"
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        toml_file = glob.glob(os.path.join(self.dest_dir, "export-*_01.toml"))[0]
        with open(toml_file, "r", encoding="utf-8") as f:
            toml_text = f.read()
        self.assertIn('extension = "js"', toml_text)
        self.assertNotIn('extension = "py"', toml_text)
        self.assertNotIn("FROM python:3.11-slim", toml_text)

    def test_127_filter_check_with_custom_exc_paths(self):
        """Combination: --mode filter-check with a custom --exc-paths regex."""
        main_path = os.path.join(self.src_dir, "main.py")
        utils_path = os.path.join(self.src_dir, "utils", "helper.py")

        res = self._run_script(
            "--mode", "filter-check",
            "--exc-paths", ".*/utils/.*",
            "--paths-to-check", main_path, utils_path
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn(f"[MATCH] -> {main_path}", res.stdout)
        self.assertIn(f"[REJECTED] -> {utils_path}", res.stdout)

    def test_128_filter_check_with_inc_ext(self):
        """Combination: --mode filter-check with --inc-ext rejects paths outside the extension set."""
        main_path = os.path.join(self.src_dir, "main.py")
        app_path = os.path.join(self.src_dir, "app.js")

        res = self._run_script(
            "--mode", "filter-check",
            "--inc-ext", ".*\\.py$",
            "--paths-to-check", main_path, app_path
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn(f"[MATCH] -> {main_path}", res.stdout)
        self.assertIn(f"[REJECTED] -> {app_path}", res.stdout)

    # ─── 129–133: MISSING ARGUMENT VALUES (argparse exit code 2) ─────────────

    def test_129_missing_format_value_before_flag(self):
        """Missing argument: --format without a value followed by another flag exits 2."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "--tree-view"
        )
        self.assertEqual(res.returncode, 2)
        self.assertIn("expected one argument", res.stderr)
        self.assertFalse(os.path.exists(self.dest_dir))

    def test_130_missing_max_file_value_at_end(self):
        """Missing argument: --max-file with no value at end of command exits 2."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--max-chunk", "0.05", "--max-file"
        )
        self.assertEqual(res.returncode, 2)
        self.assertIn("expected one argument", res.stderr)
        self.assertFalse(os.path.exists(self.dest_dir))

    def test_131_missing_src_values(self):
        """Missing argument: --src followed directly by another flag exits 2."""
        res = self._run_script("--src", "--dest", self.dest_dir, "--group-ext")
        self.assertEqual(res.returncode, 2)
        self.assertIn("expected at least one argument", res.stderr)
        self.assertFalse(os.path.exists(self.dest_dir))

    def test_132_missing_paths_to_check_values_in_filter_check(self):
        """Missing argument: --paths-to-check with no paths in filter-check mode exits 2."""
        res = self._run_script(
            "--mode", "filter-check",
            "--paths-to-check", "--dest", self.dest_dir
        )
        self.assertEqual(res.returncode, 2)
        self.assertIn("expected at least one argument", res.stderr)
        self.assertFalse(os.path.exists(self.dest_dir))

    def test_133_missing_base_filename_value_with_log_file(self):
        """Missing argument: --base-filename with no value after --log-file exits 2 and writes no log."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--log-file", "--base-filename"
        )
        self.assertEqual(res.returncode, 2)
        self.assertIn("expected one argument", res.stderr)
        self.assertFalse(os.path.exists(self.dest_dir))

    # ─── 134–200: EXTENDED COMBINATION TESTS ──────────────────────────────────

    def _run_ok(self, *args):
        res = self._run_script(*args)
        self.assertEqual(res.returncode, 0, res.stderr)
        return res

    def _count(self, pattern):
        return len(glob.glob(os.path.join(self.dest_dir, pattern)))

    def _read_one(self, pattern):
        matches = glob.glob(os.path.join(self.dest_dir, pattern))
        self.assertEqual(len(matches), 1, f"{pattern} matched {matches}")
        with open(matches[0], "r", encoding="utf-8") as f:
            return f.read()

    def _xml_file_count(self, pattern):
        matches = glob.glob(os.path.join(self.dest_dir, pattern))
        self.assertEqual(len(matches), 1, f"{pattern} matched {matches}")
        return len(ET.parse(matches[0]).getroot().findall("./files/file"))

    def test_134_yaml_group_ext_with_inc_ext(self):
        """Combination: --group-ext with --inc-ext on default YAML output."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertIn("greet", self._read_one("export-*_py_01.yaml"))
        self.assertIn("console.log", self._read_one("export-*_js_01.yaml"))

    def test_135_json_group_ext_with_inc_ext(self):
        """Combination: --format json with --group-ext and --inc-ext."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        py_data = json.loads(self._read_one("export-*_py_01.json"))
        js_data = json.loads(self._read_one("export-*_js_01.json"))
        self.assertIn("files", py_data)
        self.assertIn("files", js_data)

    def test_136_xml_group_ext_with_inc_ext(self):
        """Combination: --format xml with --group-ext and --inc-ext produces one valid XML per extension."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(self._xml_file_count("export-*_py_01.xml"), 2)
        self.assertEqual(self._xml_file_count("export-*_js_01.xml"), 1)

    def test_137_toml_group_ext_with_inc_ext(self):
        """Combination: --format toml with --group-ext and --inc-ext."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertIn('extension = "py"', self._read_one("export-*_py_01.toml"))
        self.assertIn('extension = "js"', self._read_one("export-*_js_01.toml"))

    def test_138_yml_group_ext_with_inc_ext(self):
        """Combination: --format yml with --group-ext and --inc-ext."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "yml", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertTrue(self._read_one("export-*_py_01.yml").startswith("files:\n"))
        self.assertTrue(self._read_one("export-*_js_01.yml").startswith("files:\n"))

    def test_139_xml_with_max_chunk(self):
        """Combination: --format xml with --max-chunk produces multiple parseable XML chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].xml")))
        self.assertGreater(len(chunks), 1)
        for chunk in chunks:
            ET.parse(chunk)
        self.assertEqual(self._get_report()["results"]["summary"]["chunks_generated"], len(chunks))

    def test_140_toml_with_max_chunk(self):
        """Combination: --format toml with --max-chunk rotates output into multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].toml")))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(self._get_report()["results"]["summary"]["chunks_generated"], len(chunks))

    def test_141_yml_with_max_chunk(self):
        """Combination: --format yml with --max-chunk rotates output into multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "yml", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].yml")))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(self._get_report()["results"]["summary"]["chunks_generated"], len(chunks))

    def test_142_txt_with_max_chunk(self):
        """Combination: --format txt with --max-chunk rotates output into multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].txt")))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(self._get_report()["results"]["summary"]["chunks_generated"], len(chunks))

    def test_143_json_group_ext_with_max_chunk(self):
        """Combination: --format json with --group-ext and --max-chunk chunks each extension separately."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--group-ext", "--max-chunk", "0.05",
            "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertGreaterEqual(self._count("export-*_py_[0-9][0-9].json"), 2)
        self.assertGreaterEqual(self._count("export-*_js_[0-9][0-9].json"), 1)

    def test_144_xml_with_tree_view(self):
        """Combination: --format xml with --tree-view emits the XML export and the tree manifest."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--tree-view", "--inc-ext", ".*\\.xml$"
        )
        self.assertEqual(self._xml_file_count("export-*_01.xml"), 1)
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_145_toml_with_tree_view(self):
        """Combination: --format toml with --tree-view emits the TOML export and the tree manifest."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--tree-view", "--inc-ext", ".*\\.py$"
        )
        self.assertIn('extension = "py"', self._read_one("export-*_01.toml"))
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_146_txt_with_tree_view(self):
        """Combination: --format txt with --tree-view emits the TXT export and the tree manifest."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--tree-view", "--inc-ext", ".*\\.js$"
        )
        self.assertIn("console.log('init');", self._read_one("export-*_01.txt"))
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_147_yml_with_tree_view(self):
        """Combination: --format yml with --tree-view emits the YML export and the tree manifest."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "yml", "--tree-view", "--inc-ext", ".*\\.js$"
        )
        self.assertTrue(self._read_one("export-*_01.yml").startswith("files:\n"))
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_148_json_with_log_file(self):
        """Combination: --format json with --log-file writes both the JSON export and a log file."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--log-file"
        )
        self.assertEqual(self._count("export-*_01.json"), 1)
        self.assertIn("Export complete!", self._read_one("export-*.log"))

    def test_149_xml_with_log_file(self):
        """Combination: --format xml with --log-file writes the XML export and a log file."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--log-file", "--inc-ext", ".*\\.xml$"
        )
        self.assertEqual(self._xml_file_count("export-*_01.xml"), 1)
        self.assertEqual(self._count("export-*.log"), 1)

    def test_150_toml_with_log_console(self):
        """Combination: --format toml with --log-console prints the launch banner."""
        res = self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--log-console", "--inc-ext", ".*\\.py$"
        )
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertEqual(self._count("export-*_01.toml"), 1)

    def test_151_txt_with_log_console_and_log_file(self):
        """Combination: --format txt with --log-console and --log-file prints banners and writes the log."""
        res = self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--log-console", "--log-file", "--inc-ext", ".*\\.js$"
        )
        self.assertIn("SCAN & EXPORT REPORT", res.stdout)
        self.assertIn("Export complete!", self._read_one("export-*.log"))

    def test_152_json_with_base_filename(self):
        """Combination: --format json with --base-filename names the JSON export and report consistently."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--base-filename", "bundle", "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(self._count("bundle-*_01.json"), 1)
        self.assertEqual(self._get_report("bundle")["configuration"]["format"], "json")

    def test_153_toml_with_base_filename(self):
        """Combination: --format toml with --base-filename names the TOML export consistently."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--base-filename", "bundle_toml", "--inc-ext", ".*\\.js$"
        )
        self.assertIn('extension = "js"', self._read_one("bundle_toml-*_01.toml"))
        self.assertEqual(self._get_report("bundle_toml")["configuration"]["format"], "toml")

    def test_154_yml_with_base_filename(self):
        """Combination: --format yml with --base-filename names the YML export consistently."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "yml", "--base-filename", "bundle_yml", "--inc-ext", ".*\\.js$"
        )
        self.assertTrue(self._read_one("bundle_yml-*_01.yml").startswith("files:\n"))
        self.assertEqual(self._get_report("bundle_yml")["configuration"]["format"], "yml")

    def test_155_txt_with_base_filename(self):
        """Combination: --format txt with --base-filename names the TXT export consistently."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--base-filename", "bundle_txt", "--inc-ext", ".*\\.py$"
        )
        self.assertIn("def greet():", self._read_one("bundle_txt-*_01.txt"))
        self.assertEqual(self._get_report("bundle_txt")["configuration"]["format"], "txt")

    def test_156_json_with_max_file(self):
        """Combination: --format json with --max-file rejects the oversized file from the report."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--max-file", "10"
        )
        self.assertEqual(self._get_report()["results"]["summary"]["total_size_rejected"], 1)
        self.assertEqual(self._count("export-*_01.json"), 1)

    def test_157_xml_with_max_file(self):
        """Combination: --format xml with --max-file rejects the oversized file from the report."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "xml", "--max-file", "10"
        )
        self.assertEqual(self._get_report()["results"]["summary"]["total_size_rejected"], 1)
        self.assertEqual(self._xml_file_count("export-*_01.xml"), 5)

    def test_158_toml_with_max_file(self):
        """Combination: --format toml with --max-file rejects the oversized file from the report."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "toml", "--max-file", "10"
        )
        self.assertEqual(self._get_report()["results"]["summary"]["total_size_rejected"], 1)
        self.assertNotIn("large", self._read_one("export-*_01.toml"))

    def test_159_txt_with_max_file(self):
        """Combination: --format txt with --max-file rejects the oversized file from the report."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--max-file", "10"
        )
        self.assertEqual(self._get_report()["results"]["summary"]["total_size_rejected"], 1)
        self.assertNotIn("xxxxxxxxxx", self._read_one("export-*_01.txt"))

    def test_160_paths_export_with_xml(self):
        """Combination: --mode paths-export with --format xml exports explicit paths as XML."""
        ignored_js = os.path.join(self.src_dir, "node_modules", "ignore_me.js")
        ignored_log = os.path.join(self.src_dir, "debug.log")
        self._run_ok(
            "--mode", "paths-export", "--format", "xml",
            "--src", ignored_js, ignored_log, "--dest", self.dest_dir
        )
        self.assertEqual(self._xml_file_count("export-*_01.xml"), 2)

    def test_161_paths_export_with_toml(self):
        """Combination: --mode paths-export with --format toml keeps explicit paths despite default exclusions."""
        ignored_js = os.path.join(self.src_dir, "node_modules", "ignore_me.js")
        self._run_ok(
            "--mode", "paths-export", "--format", "toml",
            "--src", ignored_js, "--dest", self.dest_dir
        )
        self.assertIn("module.exports = {};", self._read_one("export-*_01.toml"))

    def test_162_paths_export_with_txt(self):
        """Combination: --mode paths-export with --format txt keeps the log file content."""
        debug_log = os.path.join(self.src_dir, "debug.log")
        res = self._run_ok(
            "--mode", "paths-export", "--format", "txt",
            "--src", debug_log, "--dest", self.dest_dir
        )
        self.assertIn("ALL REGEX FILTERS BYPASSED", res.stdout)
        self.assertIn("2026-01-01 INFO boot", self._read_one("export-*_01.txt"))

    def test_163_paths_export_with_group_ext(self):
        """Combination: --mode paths-export with --group-ext creates one stream per explicit extension."""
        ignored_js = os.path.join(self.src_dir, "node_modules", "ignore_me.js")
        debug_log = os.path.join(self.src_dir, "debug.log")
        self._run_ok(
            "--mode", "paths-export", "--group-ext",
            "--src", ignored_js, debug_log, "--dest", self.dest_dir
        )
        self.assertEqual(self._count("export-*_js_01.yaml"), 1)
        self.assertEqual(self._count("export-*_log_01.yaml"), 1)

    def test_164_paths_export_with_log_file(self):
        """Combination: --mode paths-export with --log-file writes a log for the bypassed run."""
        debug_log = os.path.join(self.src_dir, "debug.log")
        self._run_ok(
            "--mode", "paths-export", "--log-file",
            "--src", debug_log, "--dest", self.dest_dir
        )
        self.assertIn("Export complete!", self._read_one("export-*.log"))

    def test_165_paths_export_with_tree_view(self):
        """Combination: --mode paths-export with --tree-view writes the tree manifest."""
        debug_log = os.path.join(self.src_dir, "debug.log")
        self._run_ok(
            "--mode", "paths-export", "--tree-view",
            "--src", debug_log, "--dest", self.dest_dir
        )
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_166_filter_check_with_exc_ext(self):
        """Combination: --mode filter-check with --exc-ext rejects the excluded extension."""
        main_path = os.path.join(self.src_dir, "main.py")
        log_path = os.path.join(self.src_dir, "debug.log")
        res = self._run_script(
            "--mode", "filter-check", "--exc-ext", ".*\\.log$",
            "--paths-to-check", main_path, log_path
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn(f"[MATCH] -> {main_path}", res.stdout)
        self.assertIn(f"[REJECTED] -> {log_path}", res.stdout)

    def test_167_filter_check_with_inc_paths(self):
        """Combination: --mode filter-check with --inc-paths rejects paths outside the include regex."""
        main_path = os.path.join(self.src_dir, "main.py")
        helper_path = os.path.join(self.src_dir, "utils", "helper.py")
        res = self._run_script(
            "--mode", "filter-check", "--inc-paths", ".*/utils/.*",
            "--paths-to-check", main_path, helper_path
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn(f"[REJECTED] -> {main_path}", res.stdout)
        self.assertIn(f"[MATCH] -> {helper_path}", res.stdout)

    def test_168_filter_check_all_match_with_group_ext_and_tree_view(self):
        """Combination: --mode filter-check with output options exits 0 and creates no output."""
        main_path = os.path.join(self.src_dir, "main.py")
        app_path = os.path.join(self.src_dir, "app.js")
        res = self._run_ok(
            "--mode", "filter-check", "--group-ext", "--tree-view",
            "--paths-to-check", main_path, app_path, "--dest", self.dest_dir
        )
        self.assertIn(f"[MATCH] -> {app_path}", res.stdout)
        self.assertFalse(os.path.exists(self.dest_dir))

    def test_169_filter_check_rejects_extensionless_with_inc_ext(self):
        """Combination: --mode filter-check with --inc-ext rejects extensionless files like Dockerfile."""
        dockerfile = os.path.join(self.src_dir, "Dockerfile")
        res = self._run_script(
            "--mode", "filter-check", "--inc-ext", ".*\\.py$",
            "--paths-to-check", dockerfile
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn(f"[REJECTED] -> {dockerfile}", res.stdout)

    def test_170_inc_paths_with_inc_ext(self):
        """Combination: --inc-paths and --inc-ext both restrict the export to Python files."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*\\.(py|js)$", "--inc-ext", ".*\\.py$"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("greet", content)
        self.assertNotIn("console.log", content)

    def test_171_inc_paths_with_exc_paths(self):
        """Combination: --inc-paths with --exc-paths keeps files matching one and not the other."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*\\.(py|js)$", "--exc-paths", ".*/utils/.*"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("console.log", content)
        self.assertNotIn("VALUE = 42", content)

    def test_172_exc_paths_with_exc_ext(self):
        """Combination: --exc-paths and --exc-ext together remove both the Dockerfile and XML file."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-paths", ".*Dockerfile$", "--exc-ext", ".*\\.xml$"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("greet", content)
        self.assertNotIn("FROM python", content)
        self.assertNotIn("CDATA", content)

    def test_173_inc_ext_with_exc_ext(self):
        """Combination: --inc-ext and --exc-ext together keep Python and drop JavaScript."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-ext", ".*\\.(py|js)$", "--exc-ext", ".*\\.js$"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("greet", content)
        self.assertNotIn("console.log", content)

    def test_174_exc_paths_with_group_ext(self):
        """Combination: --exc-paths with --group-ext removes matching files from their extension stream."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-paths", ".*/utils/.*", "--group-ext", "--inc-ext", ".*\\.(py|js)$"
        )
        py_content = self._read_one("export-*_py_01.yaml")
        self.assertIn("greet", py_content)
        self.assertNotIn("VALUE = 42", py_content)
        self.assertEqual(self._count("export-*_js_01.yaml"), 1)

    def test_175_inc_paths_with_group_ext_and_json(self):
        """Combination: --inc-paths with --group-ext and --format json emits only the matching extension."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*\\.py$", "--group-ext", "--format", "json"
        )
        self.assertEqual(self._count("export-*_py_01.json"), 1)
        self.assertEqual(self._count("export-*_js_01.json"), 0)

    def test_176_inc_paths_with_tree_view(self):
        """Combination: --inc-paths with --tree-view writes a manifest for the filtered tree."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*\\.py$", "--tree-view"
        )
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)
        self.assertIn("tree_manifest", self._get_report()["results"])

    def test_177_exc_paths_with_tree_view(self):
        """Combination: --exc-paths with --tree-view writes a manifest and excludes the matched path."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-paths", ".*/utils/.*", "--tree-view"
        )
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)
        self.assertNotIn("VALUE = 42", self._read_one("export-*_01.yaml"))

    def test_178_inc_ext_with_max_file(self):
        """Combination: --inc-ext filters files before applying the size limit."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "txt", "--inc-ext", ".*\\.js$", "--max-file", "10"
        )
        summary = self._get_report()["results"]["summary"]
        self.assertEqual(summary["total_size_rejected"], 0)
        self.assertGreater(summary["total_regex_excluded"], 0)
        content = self._read_one("export-*_01.txt")
        self.assertIn("console.log('init');", content)
        self.assertNotIn("xxxxxxxx", content)

    def test_179_exc_ext_with_max_chunk(self):
        """Combination: --exc-ext with --max-chunk rotates the remaining files into multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-ext", ".*\\.xml$", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].yaml")))
        self.assertGreater(len(chunks), 1)
        for chunk in chunks:
            with open(chunk, "r", encoding="utf-8") as f:
                self.assertNotIn("CDATA", f.read())

    def test_180_exc_ext_with_log_file(self):
        """Combination: --exc-ext with --log-file excludes the extension and still writes the log."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--exc-ext", ".*\\.js$", "--log-file", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertNotIn("console.log", self._read_one("export-*_01.yaml"))
        self.assertEqual(self._count("export-*.log"), 1)

    def test_181_inc_paths_with_max_chunk(self):
        """Combination: --inc-paths with --max-chunk applies the path filter before chunking."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-paths", ".*\\.(py|js)$", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].yaml")))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(self._get_report()["results"]["summary"]["chunks_generated"], len(chunks))

    def test_182_multiple_src_with_group_ext(self):
        """Combination: multiple --src values with --group-ext merge both directories into one stream per extension."""
        self._run_ok(
            "--src", self.src_dir, self.extra_src_dir,
            "--dest", self.dest_dir, "--group-ext", "--inc-ext", ".*\\.py$"
        )
        content = self._read_one("export-*_py_01.yaml")
        self.assertIn("greet", content)
        self.assertIn("class Service:", content)

    def test_183_multiple_src_with_format_xml(self):
        """Combination: multiple --src values with --format xml include files from both directories."""
        self._run_ok(
            "--src", self.src_dir, self.extra_src_dir,
            "--dest", self.dest_dir, "--format", "xml"
        )
        self.assertEqual(self._xml_file_count("export-*_01.xml"), 6)

    def test_184_comma_delimited_src_with_tree_view(self):
        """Combination: comma-delimited --src with --tree-view exports both paths and writes the manifest."""
        delimited_src = f"{os.path.join(self.src_dir, 'utils')},{os.path.join(self.extra_src_dir, 'service.py')}"
        self._run_ok(
            "--src", delimited_src, "--dest", self.dest_dir, "--tree-view"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("VALUE = 42", content)
        self.assertIn("class Service:", content)
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_185_single_file_src_with_base_filename(self):
        """Combination: a single file --src with --base-filename names the output after the custom base."""
        self._run_ok(
            "--src", os.path.join(self.src_dir, "main.py"),
            "--dest", self.dest_dir, "--base-filename", "single"
        )
        self.assertIn("greet", self._read_one("single-*_01.yaml"))
        self.assertEqual(self._count("single-*-report.json"), 1)

    def test_186_multiple_src_with_exc_paths(self):
        """Combination: multiple --src values with --exc-paths drop the matching file from the merged export."""
        self._run_ok(
            "--src", self.src_dir, self.extra_src_dir,
            "--dest", self.dest_dir, "--exc-paths", ".*service\\.py$"
        )
        content = self._read_one("export-*_01.yaml")
        self.assertIn("greet", content)
        self.assertNotIn("class Service:", content)

    def test_187_multiple_src_with_tree_view_and_json(self):
        """Combination: multiple --src values with --tree-view and --format json."""
        self._run_ok(
            "--src", self.src_dir, self.extra_src_dir,
            "--dest", self.dest_dir, "--format", "json", "--tree-view"
        )
        self.assertIn("class Service:", self._read_one("export-*_01.json"))
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_188_log_console_with_log_file_and_tree_view(self):
        """Combination: --log-console, --log-file, and --tree-view together."""
        res = self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--log-console", "--log-file", "--tree-view", "--inc-ext", ".*\\.py$"
        )
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertIn("Export complete!", self._read_one("export-*.log"))
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_189_log_console_with_paths_export(self):
        """Combination: --log-console with --mode paths-export prints the bypass banner."""
        debug_log = os.path.join(self.src_dir, "debug.log")
        res = self._run_ok(
            "--log-console", "--mode", "paths-export",
            "--src", debug_log, "--dest", self.dest_dir
        )
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertIn("ALL REGEX FILTERS BYPASSED", res.stdout)

    def test_190_log_file_with_base_filename_and_group_ext(self):
        """Combination: --log-file with --base-filename and --group-ext names all artifacts with the base."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--log-file", "--base-filename", "bundle", "--group-ext",
            "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(self._count("bundle-*.log"), 1)
        self.assertEqual(self._count("bundle-*_py_01.yaml"), 1)
        self.assertEqual(self._count("bundle-*_js_01.yaml"), 1)

    def test_191_log_file_with_max_chunk(self):
        """Combination: --log-file with --max-chunk writes the log and multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--log-file", "--max-chunk", "0.05"
        )
        self.assertEqual(self._count("export-*.log"), 1)
        self.assertGreater(self._count("export-*_[0-9][0-9].yaml"), 1)

    def test_192_base_filename_with_tree_view(self):
        """Combination: --base-filename with --tree-view names the tree manifest with the base."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "bundle", "--tree-view", "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(self._count("bundle-*-exported-tree.json"), 1)
        self.assertIn("tree_manifest", self._get_report("bundle")["results"])

    def test_193_base_filename_with_group_ext_and_json(self):
        """Combination: --base-filename with --group-ext and --format json."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "bundle", "--group-ext", "--format", "json",
            "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(self._count("bundle-*_py_01.json"), 1)

    def test_194_base_filename_with_max_chunk(self):
        """Combination: --base-filename with --max-chunk names every chunk with the base."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "bundle", "--max-chunk", "0.05"
        )
        chunks = sorted(glob.glob(os.path.join(self.dest_dir, "bundle-*_[0-9][0-9].yaml")))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(self._get_report("bundle")["results"]["summary"]["chunks_generated"], len(chunks))

    def test_195_base_filename_with_max_file(self):
        """Combination: --base-filename with --max-file records the size rejection in the named report."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "bundle", "--max-file", "10"
        )
        self.assertEqual(self._get_report("bundle")["results"]["summary"]["total_size_rejected"], 1)

    def test_196_group_ext_with_max_file(self):
        """Combination: --group-ext with --max-file rejects the oversized txt file from its own stream."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--group-ext", "--max-file", "10"
        )
        self.assertEqual(self._get_report()["results"]["summary"]["total_size_rejected"], 1)
        self.assertEqual(self._count("export-*_py_01.yaml"), 1)

    def test_197_group_ext_with_exc_ext(self):
        """Combination: --group-ext with --exc-ext drops the excluded extension stream entirely."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--group-ext", "--exc-ext", ".*\\.js$", "--inc-ext", ".*\\.(py|js)$"
        )
        self.assertEqual(self._count("export-*_py_01.yaml"), 1)
        self.assertEqual(self._count("export-*_js_01.yaml"), 0)

    def test_198_tree_view_with_max_chunk(self):
        """Combination: --tree-view with --max-chunk writes one manifest alongside multiple chunks."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--tree-view", "--max-chunk", "0.05"
        )
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)
        self.assertGreater(self._count("export-*_[0-9][0-9].yaml"), 1)

    def test_199_tree_view_with_log_console_and_group_ext(self):
        """Combination: --tree-view with --log-console and --group-ext."""
        res = self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--tree-view", "--log-console", "--group-ext", "--inc-ext", ".*\\.py$"
        )
        self.assertIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)
        self.assertEqual(self._count("export-*_py_01.yaml"), 1)

    def test_200_all_output_options_with_json_and_base_filename(self):
        """Combination: --format json with --base-filename, --tree-view, and --log-file together."""
        self._run_ok(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--base-filename", "bundle",
            "--tree-view", "--log-file", "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(self._count("bundle-*_01.json"), 1)
        self.assertEqual(self._count("bundle-*-exported-tree.json"), 1)
        self.assertEqual(self._count("bundle-*.log"), 1)
        self.assertEqual(self._get_report("bundle")["configuration"]["format"], "json")


if __name__ == "__main__":
    unittest.main(verbosity=2)