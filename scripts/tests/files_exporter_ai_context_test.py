#!/usr/bin/env python3
import glob
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

# ─── Dynamic Script Locator ───────────────────────────────────────────────────
current_dir = os.path.dirname(os.path.abspath(__file__))
SCRIPT_NAMES = ["files-exporter.py", "files-exporter-v3.py"]
SCRIPT_PATH = None

for name in SCRIPT_NAMES:
    curr = current_dir
    while curr and curr != os.path.dirname(curr):
        candidate = os.path.join(curr, name)
        if os.path.exists(candidate):
            SCRIPT_PATH = candidate
            break
        curr = os.path.dirname(curr)
    if SCRIPT_PATH:
        break

if not SCRIPT_PATH:
    for name in SCRIPT_NAMES:
        candidate = os.path.join(os.getcwd(), name)
        if os.path.exists(candidate):
            SCRIPT_PATH = candidate
            break

if not SCRIPT_PATH:
    print(f"🚨 CRITICAL: Cannot locate '{SCRIPT_NAMES[0]}' in the directory tree.", file=sys.stderr)
    sys.exit(1)


FILE_DESCRIPTIONS = {
    "src/ugly.py": "Python file with blank lines and trailing spaces",
    "src/instructions.md": "Markdown file containing AI instructions",
    "src/.gitignore": "Gitignore file specifying exclusions",
    "src/test.secret": "Root secret file (should be ignored)",
    "src/secret_dir/hidden.py": "Nested secret file (should be ignored)",
    "src/data.json": "Standard JSON file",
    "src/main.js": "Standard JS file",
    "src/index.html": "Standard HTML file"
}


def build_ascii_workspace_tree(root_dir):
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


class TestAiContextFeatures(unittest.TestCase):
    @classmethod
    def _populate_workspace(cls, root_dir):
        src_dir = os.path.join(root_dir, "src")
        os.makedirs(src_dir, exist_ok=True)

        def write_rel(rel_path, content):
            full_path = os.path.join(src_dir, rel_path)
            os.makedirs(os.path.dirname(full_path), exist_ok=True)
            with open(full_path, "w", encoding="utf-8") as f:
                f.write(content)

        write_rel("ugly.py", "def test():\n    \n    print('test')  \n\n")
        write_rel("instructions.md", "Strictly analyze the provided codebase without generating new files.")
        write_rel(".gitignore", "*.secret\nsecret_dir/")
        write_rel("test.secret", "hide me")
        write_rel("secret_dir/hidden.py", "print('hidden')")
        write_rel("data.json", '{\n  "key": "value"\n}\n')
        write_rel("main.js", "function init() {\n    return 42;\n}\n")
        write_rel("index.html", "<html>\n<body>Hello</body>\n</html>\n")

        return src_dir

    @classmethod
    def setUpClass(cls):
        preview_dir = tempfile.mkdtemp()
        try:
            cls._populate_workspace(preview_dir)
            tree_ascii = build_ascii_workspace_tree(preview_dir)
        finally:
            shutil.rmtree(preview_dir)

        banner = (
            f"\n{'=' * 96}\n"
            f"📁 TEST WORKSPACE FOLDER & FILE STRUCTURE (AI Context & Transform Fixtures)\n"
            f"{'=' * 96}\n"
            f"{tree_ascii}\n"
            f"{'=' * 96}\n"
        )
        print(banner, file=sys.stderr, flush=True)

    def setUp(self):
        keep_workspace = os.environ.get("KEEP_TEST_WORKSPACE") == "1"

        if keep_workspace:
            workspace_root = os.environ.get("TEST_WORKSPACE_DIR", os.path.join(os.path.dirname(__file__), "tests_workspace"))
            self.test_dir = os.path.join(workspace_root, self._testMethodName)
            if os.path.exists(self.test_dir):
                shutil.rmtree(self.test_dir)
            os.makedirs(self.test_dir)
        else:
            self.test_dir = tempfile.mkdtemp()

        self.src_dir = self._populate_workspace(self.test_dir)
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
        if os.environ.get("KEEP_TEST_WORKSPACE") != "1":
            shutil.rmtree(self.test_dir)
        print(f"{'=' * 96}", file=sys.stderr, flush=True)

    def _sanitize_display_path(self, value):
        return (
            value.replace(self.src_dir, "<TEST_WORKSPACE>/src")
            .replace(self.dest_dir, "<TEST_WORKSPACE>/out")
            .replace(self.test_dir, "<TEST_WORKSPACE>")
        )

    def _print_test_configuration(self, args):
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
            f"   Command : python3 {os.path.basename(SCRIPT_PATH)} {' '.join(sanitized_args) if sanitized_args else '(defaults)'}",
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

    def _read_file(self, pattern):
        matches = glob.glob(os.path.join(self.dest_dir, pattern))
        self.assertEqual(len(matches), 1, f"Expected 1 match for {pattern}, got {len(matches)}")
        with open(matches[0], "r", encoding="utf-8") as f:
            return f.read()

    def _count(self, pattern):
        return len(glob.glob(os.path.join(self.dest_dir, pattern)))

    # ─── CORE AI CONTEXT & TRANSFORMATION TESTS (1-14) ────────────────────────

    def test_201_ai_context_manifest_generation(self):
        """Test AI readiness flags correctly generate the separate -ai-context.md file."""
        inst_path = os.path.join(self.src_dir, "instructions.md")
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--header-text", "System Prompt V2", "--instruction-file", inst_path, "--ascii-tree"
        )
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*-ai-context.md")
        self.assertIn("System Prompt V2", content)
        self.assertIn("Strictly analyze the provided codebase", content)
        self.assertIn("└── ugly.py", content)

    def test_202_minify_and_line_numbers(self):
        """Test content transformations: removing blank lines and prepending line counts."""
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--inc-ext", "py", "--minify", "--line-numbers"
        )
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*_01.yaml")
        self.assertIn("   1 | def test():", content)
        self.assertIn("   2 |     print('test')", content)
        self.assertNotIn("print('test')  ", content)

    def test_203_gitignore_parsing(self):
        """Test --use-gitignore successfully parses local .gitignore files and drops matches."""
        res_gi = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--base-filename", "gi", "--use-gitignore"
        )
        self.assertEqual(res_gi.returncode, 0)
        gi_content = self._read_file("gi-*_01.yaml")
        self.assertNotIn('extension: "secret"', gi_content)
        self.assertNotIn('filename: "hidden"', gi_content)

    def test_explicit_gitignored_sources_and_anchored_rules(self):
        with open(os.path.join(self.src_dir, ".gitignore"), "w", encoding="utf-8") as f:
            f.write("/secret_dir/\n/ugly.py\n*.secret\n")

        for name, source, kind in [
            ("directory", os.path.join(self.src_dir, "secret_dir"), "directory"),
            ("file", os.path.join(self.src_dir, "ugly.py"), "file"),
            ("wildcard-file", os.path.join(self.src_dir, "test.secret"), "file"),
        ]:
            with self.subTest(name=name):
                dest = os.path.join(self.test_dir, "out-" + name)
                res = self._run_script("--src", source, "--dest", dest, "--use-gitignore", "--tree-view")
                self.assertEqual(res.returncode, 0, res.stderr)
                with open(glob.glob(os.path.join(dest, "*-report.json"))[0], encoding="utf-8") as f:
                    results = json.load(f)["results"]
                self.assertEqual(results["summary"]["total_exported"], 0)
                self.assertEqual(results["summary"]["total_regex_excluded"], int(kind == "file"))
                root = results["excluded_tree_manifest"]["root"]
                entry = root if kind == "directory" else root["children"][os.path.basename(source)]
                self.assertEqual((entry["absolute_path"], entry["type"], entry["reason"]), (source, kind, "filter"))

    def test_gitignore_slash_patterns_match_base_and_filter_check_paths(self):
        spec = importlib.util.spec_from_file_location("files_exporter", SCRIPT_PATH)
        exporter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(exporter)
        for rule in ("/secret_dir/hidden.py", "secret_dir/hidden.py"):
            with self.subTest(rule=rule):
                regex = exporter._gitignore_line_to_regex(rule, base_dir=self.src_dir)
                self.assertIsNotNone(regex.search("./secret_dir/hidden.py"))
                self.assertIsNotNone(regex.search(os.path.join(self.src_dir, "secret_dir", "hidden.py").replace("\\", "/")))
                self.assertIsNone(regex.search("/other" + self.src_dir.replace("\\", "/") + "/secret_dir/hidden.py"))

    def test_204_stdout_mode_suppression(self):
        """Test --stdout pipes format directly to stdout and suppresses ai-context/reports from disk."""
        inst_path = os.path.join(self.src_dir, "instructions.md")
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--header-text", "X-Header",
            "--instruction-file", inst_path, "--ascii-tree", "--stdout"
        )
        self.assertEqual(res.returncode, 0)
        exported_json = json.loads(res.stdout)
        exported_names = [f"{entry['filename']}.{entry['extension']}" for entry in exported_json["files"]]
        self.assertIn("ugly.py", exported_names)
        self.assertNotIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        if os.path.exists(self.dest_dir):
            self.assertEqual(len(os.listdir(self.dest_dir)), 0)

    def test_205_header_only_manifest(self):
        """Test that passing only --header-text generates a valid context manifest without other sections."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--header-text", "Custom Header Only")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*-ai-context.md")
        self.assertIn("Custom Header Only", content)
        self.assertNotIn("Directory Structure", content)
        self.assertNotIn("AI Instructions", content)

    def test_206_ascii_tree_only_manifest(self):
        """Test that passing only --ascii-tree generates a valid context manifest without other sections."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--ascii-tree")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*-ai-context.md")
        self.assertIn("Directory Structure", content)
        self.assertNotIn("Context Header", content)
        self.assertNotIn("AI Instructions", content)

    def test_207_missing_instruction_file_aborts(self):
        """Test that providing a non-existent instruction file aborts the script with code 2."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--instruction-file", "does_not_exist.md")
        self.assertEqual(res.returncode, 2)
        self.assertIn("Instruction file not found", res.stderr)

    def test_208_line_numbers_only(self):
        """Test --line-numbers standalone to ensure it preserves blank lines but numbers them."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--inc-ext", "py", "--line-numbers")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*_01.yaml")
        self.assertIn("   1 | def test():", content)
        self.assertIn("   2 |     ", content)
        self.assertIn("   3 |     print('test')", content)

    def test_209_minify_only(self):
        """Test --minify standalone to ensure it removes blanks and trailing whitespace without numbering."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--inc-ext", "py", "--minify")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*_01.yaml")
        self.assertIn("      def test():\n          print('test')\n", content)
        self.assertNotIn("print('test')  ", content)
        self.assertNotIn(" | ", content)

    def test_210_gitignore_complex_patterns(self):
        """Test --use-gitignore with wildcard matching and directory exclusion."""
        with open(os.path.join(self.src_dir, "temp_cache.tmp"), "w") as f:
            f.write("junk")
        with open(os.path.join(self.src_dir, ".gitignore"), "a") as f:
            f.write("\n*.tmp\n")
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--use-gitignore")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*_01.yaml")
        self.assertNotIn('filename: "temp_cache"', content)

    def test_211_ai_context_with_chunking(self):
        """Test that chunking does not duplicate or interfere with AI context generation."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--max-chunk", "0.05", "--header-text", "Chunked")
        self.assertEqual(res.returncode, 0)
        self.assertGreater(self._count("export-*_*.yaml"), 1)
        self.assertEqual(self._count("export-*-ai-context.md"), 1)

    def test_212_ai_context_with_group_ext(self):
        """Test that grouping by extension does not duplicate the AI context manifest."""
        res = self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--group-ext", "--ascii-tree")
        self.assertEqual(res.returncode, 0)
        self.assertEqual(self._count("export-*-ai-context.md"), 1)

    def test_213_paths_export_mode_bypasses_gitignore(self):
        """Test that paths-export mode successfully exports files normally ignored by gitignore."""
        secret_file = os.path.join(self.src_dir, "test.secret")
        res = self._run_script("--mode", "paths-export", "--src", secret_file, "--dest", self.dest_dir, "--use-gitignore")
        self.assertEqual(res.returncode, 0)
        content = self._read_file("export-*_01.yaml")
        self.assertIn('filename: "test"', content)
        self.assertIn('extension: "secret"', content)

    def test_214_filter_check_mode_suppresses_manifests(self):
        """Test that filter-check mode bypasses manifest generation on disk entirely."""
        good_path = os.path.join(self.src_dir, "ugly.py")
        res = self._run_script("--mode", "filter-check", "--paths-to-check", good_path, "--header-text", "Test", "--dest", self.dest_dir)
        self.assertEqual(res.returncode, 0)
        self.assertFalse(os.path.exists(self.dest_dir))

    # ─── EXHAUSTIVE COMBINATION TESTS (46 TESTS) ──────────────────────────────

    def test_215_stdout_with_txt_format_and_minify(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "txt", "--minify", "--inc-ext", "py")
        self.assertEqual(res.returncode, 0)
        self.assertIn("def test():\n    print('test')", res.stdout)
        self.assertNotIn("LAUNCHING PYTHON EXPORTER", res.stdout)

    def test_216_stdout_with_xml_format_and_line_numbers(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "xml", "--line-numbers", "--inc-ext", "js")
        self.assertEqual(res.returncode, 0)
        self.assertIn("<![CDATA[   1 | function init() {", res.stdout)
        self.assertNotIn("LAUNCHING PYTHON EXPORTER", res.stdout)

    def test_217_stdout_with_toml_and_gitignore(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "toml", "--use-gitignore")
        self.assertEqual(res.returncode, 0)
        self.assertIn('extension = "js"', res.stdout)
        self.assertNotIn('extension = "secret"', res.stdout)

    def test_218_stdout_with_md_format_and_both_transforms(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "md", "--minify", "--line-numbers", "--inc-ext", "py")
        self.assertEqual(res.returncode, 0)
        self.assertIn("```py\n   1 | def test():\n   2 |     print('test')", res.stdout)

    def test_219_stdout_with_yml_format_and_group_ext(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "yml", "--group-ext", "--inc-ext", "py")
        self.assertEqual(res.returncode, 0)
        self.assertIn("extension: \"py\"", res.stdout)

    def test_220_stdout_with_json_and_max_file(self):
        with open(os.path.join(self.src_dir, "large.py"), "w") as f: f.write("x" * 15000)
        res = self._run_script("--src", self.src_dir, "--stdout", "--format", "json", "--max-file", "10")
        self.assertEqual(res.returncode, 0)
        data = json.loads(res.stdout)
        names = [entry["filename"] for entry in data["files"]]
        self.assertNotIn("large", names)

    def test_221_ai_context_header_with_json_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "json", "--header-text", "JSON Context")
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("JSON Context", manifest)
        self.assertEqual(self._count("export-*_01.json"), 1)

    def test_222_ai_context_instructions_with_xml_format(self):
        inst_path = os.path.join(self.src_dir, "instructions.md")
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "xml", "--instruction-file", inst_path)
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("Strictly analyze", manifest)
        self.assertEqual(self._count("export-*_01.xml"), 1)

    def test_223_ai_context_tree_with_toml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "toml", "--ascii-tree")
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("├── data.json", manifest)
        self.assertEqual(self._count("export-*_01.toml"), 1)

    def test_224_ai_context_full_with_md_format(self):
        inst_path = os.path.join(self.src_dir, "instructions.md")
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "md", "--header-text", "V3", "--instruction-file", inst_path, "--ascii-tree")
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("V3", manifest)
        self.assertIn("Strictly analyze", manifest)
        self.assertIn("├── index.html", manifest)

    def test_225_ai_context_with_txt_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "txt", "--header-text", "TXT Context")
        self.assertIn("TXT Context", self._read_file("export-*-ai-context.md"))
        self.assertEqual(self._count("export-*_01.txt"), 1)

    def test_226_ai_context_with_yml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "yml", "--ascii-tree")
        self.assertIn("├── index.html", self._read_file("export-*-ai-context.md"))
        self.assertEqual(self._count("export-*_01.yml"), 1)

    def test_227_ai_context_with_log_file(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--header-text", "LOG", "--log-file")
        self.assertIn("LOG", self._read_file("export-*-ai-context.md"))
        self.assertEqual(self._count("export-*.log"), 1)

    def test_228_ai_context_with_tree_view(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--ascii-tree", "--tree-view")
        self.assertEqual(self._count("export-*-ai-context.md"), 1)
        self.assertEqual(self._count("export-*-exported-tree.json"), 1)

    def test_229_minify_with_json_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "json", "--minify", "--inc-ext", "py")
        content = self._read_file("export-*_01.json")
        self.assertIn(r"def test():\n    print('test')", content)

    def test_230_minify_with_xml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "xml", "--minify", "--inc-ext", "py")
        content = self._read_file("export-*_01.xml")
        self.assertIn("<![CDATA[def test():\n    print('test')]]>", content)

    def test_231_minify_with_toml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "toml", "--minify", "--inc-ext", "py")
        content = self._read_file("export-*_01.toml")
        self.assertIn("def test():\\n    print('test')", content)

    def test_232_minify_with_md_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "md", "--minify", "--inc-ext", "py")
        content = self._read_file("export-*_01.md")
        self.assertIn("```py\ndef test():\n    print('test')\n```", content)

    def test_233_minify_with_yml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "yml", "--minify", "--inc-ext", "py")
        content = self._read_file("export-*_01.yml")
        self.assertIn("      def test():\n          print('test')\n", content)

    def test_234_minify_with_group_ext(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--minify", "--group-ext", "--inc-ext", "py")
        content = self._read_file("export-*_py_01.yaml")
        self.assertIn("      def test():\n          print('test')\n", content)

    def test_235_line_numbers_with_json_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "json", "--line-numbers", "--inc-ext", "js")
        content = self._read_file("export-*_01.json")
        self.assertIn(r"   1 | function init() {\n   2 |     return 42;\n   3 | }", content)

    def test_236_line_numbers_with_xml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "xml", "--line-numbers", "--inc-ext", "js")
        content = self._read_file("export-*_01.xml")
        self.assertIn("<![CDATA[   1 | function init() {\n   2 |     return 42;\n   3 | }]]>", content)

    def test_237_line_numbers_with_toml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "toml", "--line-numbers", "--inc-ext", "js")
        content = self._read_file("export-*_01.toml")
        self.assertIn("   1 | function init() {\\n   2 |     return 42;\\n   3 | }", content)

    def test_238_line_numbers_with_md_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "md", "--line-numbers", "--inc-ext", "js")
        content = self._read_file("export-*_01.md")
        self.assertIn("```js\n   1 | function init() {\n   2 |     return 42;\n   3 | }\n```", content)

    def test_239_line_numbers_with_yml_format(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "yml", "--line-numbers", "--inc-ext", "js")
        content = self._read_file("export-*_01.yml")
        self.assertIn("         1 | function init() {\n         2 |     return 42;\n         3 | }", content)

    def test_240_line_numbers_with_group_ext(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--line-numbers", "--group-ext", "--inc-ext", "js")
        content = self._read_file("export-*_js_01.yaml")
        self.assertIn("         1 | function init() {\n         2 |     return 42;\n         3 | }", content)

    def test_241_gitignore_with_format_json(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "json", "--use-gitignore")
        data = json.loads(self._read_file("export-*_01.json"))
        exported_names = [f"{entry['filename']}.{entry['extension']}" for entry in data["files"]]
        self.assertNotIn("test.secret", exported_names)
        self.assertNotIn("hidden.py", exported_names)
        self.assertIn("ugly.py", exported_names)

    def test_242_gitignore_with_format_xml(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "xml", "--use-gitignore")
        content = self._read_file("export-*_01.xml")
        self.assertNotIn("test.secret", content)

    def test_243_gitignore_with_format_toml(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "toml", "--use-gitignore")
        content = self._read_file("export-*_01.toml")
        self.assertNotIn("test.secret", content)

    def test_244_gitignore_with_format_md(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "md", "--use-gitignore")
        content = self._read_file("export-*_01.md")
        self.assertNotIn("test.secret", content)

    def test_245_gitignore_with_format_txt(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "txt", "--use-gitignore")
        content = self._read_file("export-*_01.txt")
        self.assertNotIn("test.secret", content)

    def test_246_gitignore_with_format_yml(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--format", "yml", "--use-gitignore")
        content = self._read_file("export-*_01.yml")
        self.assertNotIn("test.secret", content)

    def test_247_gitignore_with_group_ext(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--group-ext", "--use-gitignore")
        self.assertEqual(self._count("export-*_secret_01.yaml"), 0)

    def test_248_gitignore_with_max_chunk(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--use-gitignore", "--max-chunk", "0.05")
        chunks = glob.glob(os.path.join(self.dest_dir, "export-*_*.yaml"))
        for chunk in chunks:
            with open(chunk, "r", encoding="utf-8") as f:
                self.assertNotIn("test.secret", f.read())

    def test_249_gitignore_with_tree_view(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--use-gitignore", "--tree-view")
        tree = self._read_file("export-*-exported-tree.json")
        self.assertNotIn("test.secret", tree)

    def test_250_gitignore_with_base_filename(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--use-gitignore", "--base-filename", "gi")
        content = self._read_file("gi-*_01.yaml")
        self.assertNotIn("test.secret", content)

    def test_251_ai_context_header_with_max_chunk(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--header-text", "Context", "--max-chunk", "0.05")
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("Context", manifest)
        self.assertGreater(self._count("export-*_[0-9][0-9].yaml"), 1)

    def test_252_ai_context_tree_with_group_ext(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--ascii-tree", "--group-ext", "--inc-ext", "py")
        manifest = self._read_file("export-*-ai-context.md")
        self.assertIn("└── ugly.py", manifest)
        self.assertEqual(self._count("export-*_py_01.yaml"), 1)

    def test_253_ai_context_instructions_with_base_filename(self):
        inst_path = os.path.join(self.src_dir, "instructions.md")
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--instruction-file", inst_path, "--base-filename", "ai_base")
        manifest = self._read_file("ai_base-*-ai-context.md")
        self.assertIn("Strictly analyze", manifest)
        self.assertEqual(self._count("ai_base-*_01.yaml"), 1)

    def test_254_minify_with_max_chunk(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--minify", "--max-chunk", "0.05")
        chunks = glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].yaml"))
        for chunk in chunks:
            with open(chunk, "r", encoding="utf-8") as f:
                self.assertNotIn("print('test')  ", f.read())

    def test_255_line_numbers_with_max_chunk(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--line-numbers", "--max-chunk", "0.05", "--inc-ext", "js")
        chunks = glob.glob(os.path.join(self.dest_dir, "export-*_[0-9][0-9].yaml"))
        found = False
        for chunk in chunks:
            with open(chunk, "r", encoding="utf-8") as f:
                if "   1 | function init() {" in f.read():
                    found = True
        self.assertTrue(found)

    def test_256_minify_with_base_filename(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--minify", "--base-filename", "min", "--inc-ext", "py")
        content = self._read_file("min-*_01.yaml")
        self.assertIn("      def test():\n          print('test')\n", content)

    def test_257_line_numbers_with_base_filename(self):
        self._run_script("--src", self.src_dir, "--dest", self.dest_dir, "--line-numbers", "--base-filename", "ln", "--inc-ext", "py")
        content = self._read_file("ln-*_01.yaml")
        self.assertIn("         1 | def test():", content)

    def test_258_stdout_with_log_console(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--log-console")
        self.assertEqual(res.returncode, 0)
        self.assertNotIn("LAUNCHING PYTHON EXPORTER", res.stdout)
        self.assertIn("filename: \"ugly\"", res.stdout)

    def test_259_stdout_with_log_file(self):
        res = self._run_script("--src", self.src_dir, "--stdout", "--log-file")
        self.assertEqual(res.returncode, 0)
        self.assertEqual(self._count("export-*.log"), 0)
        self.assertIn("filename: \"ugly\"", res.stdout)

    def test_260_all_features_max_combo(self):
        """Combine all AI and formatting features in one aggressive test."""
        inst_path = os.path.join(self.src_dir, "instructions.md")
        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "md",
            "--group-ext",
            "--max-chunk", "0.05",
            "--minify",
            "--line-numbers",
            "--use-gitignore",
            "--header-text", "MAX COMBO",
            "--instruction-file", inst_path,
            "--ascii-tree",
            "--base-filename", "max_combo"
        )
        self.assertEqual(res.returncode, 0)

        manifest = self._read_file("max_combo-*-ai-context.md")
        self.assertIn("MAX COMBO", manifest)
        self.assertIn("Strictly analyze", manifest)
        self.assertIn("└── ugly.py", manifest)

        py_files = glob.glob(os.path.join(self.dest_dir, "max_combo-*_py_*.md"))
        self.assertGreater(len(py_files), 0)

        all_py_content = ""
        for pf in py_files:
            with open(pf, "r", encoding="utf-8") as f:
                all_py_content += f.read()

        self.assertIn("```py\n   1 | def test():\n   2 |     print('test')\n```", all_py_content)
        self.assertNotIn("test.secret", all_py_content)

    # ─── MINIFICATION TESTS BY EXTENSION FAMILY (5 TESTS) ────────────────────

    def test_261_minify_java_js_ts_c_style_comments(self):
        """Test --minify strips //, /*...*/, and /**...*/ comments for Java/JS/TS while preserving string literals."""
        java_sample = (
            "/**\n"
            " * Autogenerated by Avro\n"
            " * DO NOT EDIT DIRECTLY\n"
            " */\n"
            "public class Demo {\n"
            "    // single-line comment\n"
            "    /* inline block comment */\n"
            "    private String url = \"https://example.com/*not-a-comment*/\";\n"
            "    /*\n"
            "     * multi-line block comment\n"
            "     */\n"
            "    public String getUrl() {\n"
            "        return url; // trailing comment\n"
            "    }\n"
            "}\n"
        )
        ts_sample = (
            "// TS header comment\n"
            "/* block comment */\n"
            "export const tpl = `https://api.local // keep inside backticks`;\n"
        )
        with open(os.path.join(self.src_dir, "Demo.java"), "w", encoding="utf-8") as f:
            f.write(java_sample)
        with open(os.path.join(self.src_dir, "service.ts"), "w", encoding="utf-8") as f:
            f.write(ts_sample)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.(java|ts)$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        java_out = by_name["Demo.java"]
        self.assertNotIn("Autogenerated by Avro", java_out)
        self.assertNotIn("single-line comment", java_out)
        self.assertNotIn("inline block comment", java_out)
        self.assertNotIn("multi-line block comment", java_out)
        self.assertNotIn("trailing comment", java_out)
        self.assertIn('https://example.com/*not-a-comment*/', java_out)
        self.assertIn("public String getUrl()", java_out)

        ts_out = by_name["service.ts"]
        self.assertNotIn("TS header comment", ts_out)
        self.assertNotIn("block comment", ts_out)
        self.assertIn("`https://api.local // keep inside backticks`", ts_out)

    def test_262_minify_python_preserves_strings_and_docstrings(self):
        """Test --minify strips # comments in Python while preserving strings and triple-quoted docstrings."""
        py_sample = (
            "# top-level comment\n"
            "def compute():\n"
            "    \"\"\"Keep this triple-quoted docstring with # hash.\"\"\"\n"
            "    # inner comment to remove\n"
            "    label = \"color #ff00aa\"  # trailing comment\n"
            "    return label\n"
        )
        with open(os.path.join(self.src_dir, "doc_sample.py"), "w", encoding="utf-8") as f:
            f.write(py_sample)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.py$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        py_out = by_name["doc_sample.py"]
        self.assertNotIn("top-level comment", py_out)
        self.assertNotIn("inner comment to remove", py_out)
        self.assertNotIn("trailing comment", py_out)
        self.assertIn('"""Keep this triple-quoted docstring with # hash."""', py_out)
        self.assertIn('label = "color #ff00aa"', py_out)

    def test_263_minify_yaml_and_toml_hash_comments(self):
        """Test --minify strips # comments in YAML and TOML while preserving quoted # values."""
        yaml_sample = (
            "# YAML header comment\n"
            "app:\n"
            "  name: \"service #1\"  # inline comment\n"
            "\n"
            "  port: 8080\n"
        )
        toml_sample = (
            "# TOML header comment\n"
            "[server]\n"
            "tag = \"release #2\" # trailing toml comment\n"
            "\n"
            "port = 9090\n"
        )
        with open(os.path.join(self.src_dir, "config.yaml"), "w", encoding="utf-8") as f:
            f.write(yaml_sample)
        with open(os.path.join(self.src_dir, "settings.toml"), "w", encoding="utf-8") as f:
            f.write(toml_sample)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.(yaml|toml)$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        yaml_out = by_name["config.yaml"]
        self.assertNotIn("YAML header comment", yaml_out)
        self.assertNotIn("inline comment", yaml_out)
        self.assertIn('name: "service #1"', yaml_out)
        self.assertIn("port: 8080", yaml_out)

        toml_out = by_name["settings.toml"]
        self.assertNotIn("TOML header comment", toml_out)
        self.assertNotIn("trailing toml comment", toml_out)
        self.assertIn('tag = "release #2"', toml_out)
        self.assertIn("port = 9090", toml_out)

    def test_264_minify_xml_comments_and_extra_spaces(self):
        """Test --minify strips <!-- ... --> comments and compacts EXTRA_SPACES between XML tags."""
        xml_sample = (
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
            "<!-- multi-line\n"
            "     xml comment -->\n"
            "<root>\n"
            "    <item id=\"1\">   Hello World   </item>\n"
            "    <!-- inline xml comment -->\n"
            "    <item id=\"2\">Value</item>\n"
            "</root>\n"
        )
        with open(os.path.join(self.src_dir, "sample.xml"), "w", encoding="utf-8") as f:
            f.write(xml_sample)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.xml$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        xml_out = by_name["sample.xml"]
        self.assertNotIn("xml comment", xml_out)
        self.assertIn('<root><item id="1">   Hello World   </item><item id="2">Value</item></root>', xml_out)

    def test_265_minify_json_and_jsonc_extra_spaces(self):
        """Test --minify compacts EXTRA_SPACES in JSON and strips comments + EXTRA_SPACES in JSONC."""
        json_sample = (
            "{\n"
            "  \"service\": \"order api\",\n"
            "  \"retries\": 3,\n"
            "  \"enabled\": true\n"
            "}\n"
        )
        jsonc_sample = (
            "{\n"
            "  // jsonc single-line comment\n"
            "  \"host\": \"https://localhost:8080\",\n"
            "  /* jsonc block comment */\n"
            "  \"debug\": false\n"
            "}\n"
        )
        with open(os.path.join(self.src_dir, "payload.json"), "w", encoding="utf-8") as f:
            f.write(json_sample)
        with open(os.path.join(self.src_dir, "tsconfig_sample.jsonc"), "w", encoding="utf-8") as f:
            f.write(jsonc_sample)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.(json|jsonc)$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        self.assertEqual(
            by_name["payload.json"],
            '{"service":"order api","retries":3,"enabled":true}'
        )
        self.assertEqual(
            by_name["tsconfig_sample.jsonc"],
            '{"host":"https://localhost:8080","debug":false}'
        )

    # ─── PERFORMANCE & EDGE-CASE REGRESSION TESTS ─────────────────────────────

    def test_266_minify_edge_cases_js_regex_and_xml_cdata(self):
        """Test --minify preserves JS regex literals containing // or /* and XML CDATA comments."""
        js_edge = (
            "// top comment\n"
            "const urlRe = /https:\\/\\/[a-z]+\\/\\*/gi; // trailing comment\n"
            "/* block comment */\n"
            "export const ok = urlRe.test('https://a/*');\n"
        )
        xml_edge = (
            "<root>\n"
            "  <!-- strip outer comment -->\n"
            "  <script><![CDATA[<!-- keep cdata comment -->]]></script>\n"
            "</root>\n"
        )
        with open(os.path.join(self.src_dir, "regex_edge.js"), "w", encoding="utf-8") as f:
            f.write(js_edge)
        with open(os.path.join(self.src_dir, "cdata_edge.xml"), "w", encoding="utf-8") as f:
            f.write(xml_edge)

        res = self._run_script(
            "--src", self.src_dir, "--dest", self.dest_dir,
            "--format", "json", "--minify", "--inc-ext", ".*\\.(js|xml)$"
        )
        self.assertEqual(res.returncode, 0)
        data = json.loads(self._read_file("export-*_01.json"))
        by_name = {f"{e['filename']}.{e['extension']}": e["content"] for e in data["files"]}

        js_out = by_name["regex_edge.js"]
        self.assertNotIn("top comment", js_out)
        self.assertNotIn("trailing comment", js_out)
        self.assertNotIn("block comment", js_out)
        self.assertIn(r"/https:\/\/[a-z]+\/\*/gi", js_out)

        xml_out = by_name["cdata_edge.xml"]
        self.assertNotIn("strip outer comment", xml_out)
        self.assertIn("<![CDATA[<!-- keep cdata comment -->]]>", xml_out)

    def test_267_minify_performance_benchmark_and_token_reduction(self):
        """Benchmark --minify throughput on 50x45KB (~2.2MB) Java files and verify token reduction."""
        bench_src = os.path.join(self.test_dir, "bench_src")
        os.makedirs(bench_src, exist_ok=True)

        java_block = (
            "/**\n"
            " * Autogenerated Avro model\n"
            " * DO NOT EDIT DIRECTLY\n"
            " */\n"
            "public class BenchEntity {\n"
            "    // field documentation comment\n"
            "    private String endpoint = \"https://example.com/*keep*/\";\n"
            "    /* inline block */ private int counter = 0;\n"
            "    public String getEndpoint() {\n"
            "        /* multi-line\n"
            "           explanation */\n"
            "        return endpoint; // trailing comment\n"
            "    }\n"
            "}\n"
        )
        payload = java_block * 135  # ~48 KB per file
        for i in range(50):
            with open(os.path.join(bench_src, f"BenchEntity{i:02d}.java"), "w", encoding="utf-8") as f:
                f.write(payload)

        dest_raw = os.path.join(self.test_dir, "bench_raw")
        dest_min = os.path.join(self.test_dir, "bench_min")

        res_raw = self._run_script(
            "--src", bench_src, "--dest", dest_raw,
            "--format", "yaml", "--max-file", "100", "--inc-ext", ".*\\.java$"
        )
        self.assertEqual(res_raw.returncode, 0)

        t0 = time.perf_counter()
        res_min = self._run_script(
            "--src", bench_src, "--dest", dest_min,
            "--format", "yaml", "--max-file", "100", "--minify", "--inc-ext", ".*\\.java$"
        )
        elapsed = time.perf_counter() - t0
        self.assertEqual(res_min.returncode, 0)

        with open(glob.glob(os.path.join(dest_raw, "*-report.json"))[0], encoding="utf-8") as f:
            raw_report = json.load(f)
        with open(glob.glob(os.path.join(dest_min, "*-report.json"))[0], encoding="utf-8") as f:
            min_report = json.load(f)

        raw_tokens = raw_report["results"]["summary"]["total_estimated_tokens"]
        min_tokens = min_report["results"]["summary"]["total_estimated_tokens"]

        self.assertGreater(raw_tokens, 0, f"Expected exported Java tokens > 0, summary={raw_report['results']['summary']}")
        self.assertLess(min_tokens, raw_tokens * 0.65, f"Expected significant token reduction, got {min_tokens} vs {raw_tokens}")
        self.assertLess(elapsed, 5.0, f"Minified export of 50x45KB Java files took too long: {elapsed:.2f}s")

if __name__ == "__main__":
    unittest.main(verbosity=2)