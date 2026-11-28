#!/usr/bin/env python3
import argparse
import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="replace")

# ─── Environment & Global Variables ───────────────────────────────────────────

DIRS_TO_PARSE = []
DEST_DIR = None
OUTPUT_FORMAT = "yaml"
MAX_SIZE_BYTES = 0
MAX_OUTPUT_SIZE_BYTES = 0
GROUP_BY_EXT = False
GENERATE_LOG_CONSOLE = True
GENERATE_LOG_FILE = False
GENERATE_TREE_VIEW = False
TIMESTAMP = None
BASE_FILENAME = "export"
LOG_FILE_HANDLE = None
GENERATED_FILES = {"exports": [], "logs": [], "reports": [], "manifests": []}
PROCESSED_MANIFEST = []

# AI-readiness global flags (all disabled by default via HARDCODED_DEFAULTS)
HEADER_TEXT = ""
INSTRUCTION_TEXT = ""
MINIFY_CONTENT = False
INJECT_LINE_NUMBERS = False
USE_GITIGNORE = False
GENERATE_ASCII_TREE = False
STDOUT_MODE = False

HARDCODED_DEFAULTS = {
    'src': [os.getcwd()],
    'dest': os.path.join(os.getcwd(), "exported_files"),
    'format': 'yaml',
    'max_file': 50.0,
    'max_chunk': 0.0,
    'log_console': True,
    'log_file': False,
    'group_ext': False,
    'tree_view': False,
    # ─── AI-Readiness Feature Defaults (Disabled by Default) ───
    'header_text': '',
    'instruction_file': '',
    'minify': False,
    'line_numbers': False,
    'use_gitignore': False,
    'ascii_tree': False,
    'stdout': False,
    # ──────────────────────────────────────────────────────────
    'inc_paths': '.*',
    'exc_paths': "\n".join([
        ".*/node_modules/.*", ".*/target/.*", ".*/out/.*", ".*/\\.git/.*",
        ".*/dist/.*", ".*/build/.*", ".*/\\.turbo/.*", ".*/\\.next/.*",
        ".*/coverage/.*", ".*/\\.cache/.*", ".*\\.history/.*"
    ]),
    'inc_ext': '',
    'exc_ext': "\n".join([
        ".*\\.(log|tmp)$", ".*\\.lock$", ".*\\.zip$", ".*\\.tar$",
        ".*\\.(png|jpg|jpeg|gif|bmp|svg|webp|ico)$", ".*\\.DS_Store$", ".*\\.pyc$"
    ]),
}

# ─── Utility & Initialization Helpers ─────────────────────────────────────────

def log(msg, emoji="", add_ts=True, force_console=False):
    global GENERATE_LOG_FILE, LOG_FILE_HANDLE, GENERATE_LOG_CONSOLE, STDOUT_MODE

    if GENERATE_LOG_FILE and LOG_FILE_HANDLE:
        if add_ts:
            ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            full_msg = f"{ts} {emoji} {msg}" if emoji else f"{ts} {msg}"
        else:
            full_msg = f"{emoji} {msg}" if emoji else msg
        try:
            LOG_FILE_HANDLE.write(full_msg + "\n")
            LOG_FILE_HANDLE.flush()
        except Exception:
            pass

    if STDOUT_MODE:
        if force_console:
            print(f"{emoji} {msg}" if emoji else msg, file=sys.stderr)
        return

    if force_console or GENERATE_LOG_CONSOLE:
        print(f"{emoji} {msg}" if emoji else msg)


def compile_regexes(name, patterns):
    if not patterns:
        return []
    try:
        if isinstance(patterns, str):
            patterns = re.split(r'[\n,;]', patterns)
        patterns = [p.strip() for p in patterns if p.strip()]
        return [re.compile(p) for p in patterns]
    except re.error as e:
        log("Invalid regex in " + name + ": " + str(e), emoji="❗", force_console=True)
        sys.exit(2)


def format_size(num_bytes):
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f}MB"
    return f"{num_bytes / 1024:.1f}KB"


def estimate_tokens(content):
    """Zero-dependency heuristic estimating LLM token count (~4 chars/token)."""
    return len(content) // 4


def matches_any(text, compiled_regexes):
    if not compiled_regexes:
        return False
    return any(r.search(text) for r in compiled_regexes)


def is_file_allowed(rel_filepath, filename, filters):
    if filters['inc_paths'] and not matches_any(rel_filepath, filters['inc_paths']):
        return False
    if filters['exc_paths'] and matches_any(rel_filepath, filters['exc_paths']):
        return False
    if filters['inc_ext'] and not matches_any(filename, filters['inc_ext']):
        return False
    if filters['exc_ext'] and matches_any(filename, filters['exc_ext']):
        return False
    return True


def _gitignore_line_to_regex(raw_line):
    """Translates a single .gitignore glob rule into a compiled path regex matching './rel/path'."""
    line = raw_line.strip()
    if not line or line.startswith('#') or line.startswith('!'):
        return None

    if line.endswith('/'):
        line = line.rstrip('/')
    if not line:
        return None

    anchored = line.startswith('/')
    if anchored:
        line = line.lstrip('/')

    parts = []
    i = 0
    n = len(line)
    while i < n:
        c = line[i]
        if c == '*':
            if i + 1 < n and line[i + 1] == '*':
                if i + 2 < n and line[i + 2] == '/':
                    parts.append('(?:.+/)?')
                    i += 3
                    continue
                else:
                    parts.append('.*')
                    i += 2
                    continue
            else:
                parts.append('[^/]*')
        elif c == '?':
            parts.append('[^/]')
        elif c == '[':
            j = i + 1
            if j < n and line[j] in ('!', '^'):
                j += 1
            if j < n and line[j] == ']':
                j += 1
            while j < n and line[j] != ']':
                j += 1
            if j >= n:
                parts.append('\\[')
            else:
                stuff = line[i + 1:j]
                if stuff.startswith('!'):
                    stuff = '^' + stuff[1:]
                parts.append(f'[{stuff}]')
                i = j
        else:
            parts.append(re.escape(c))
        i += 1

    pattern_body = ''.join(parts)
    has_slash = '/' in line
    prefix = r'^\./' if (anchored or has_slash) else r'(?:^\./|.*/)'
    suffix = r'(?:/.*)?$'
    return re.compile(prefix + pattern_body + suffix)


def get_gitignore_filters(source_dirs):
    """Parses .gitignore files in target source roots into compiled exclusion regexes."""
    patterns = []
    for src in source_dirs:
        root = src if os.path.isdir(src) else os.path.dirname(src)
        gi_path = os.path.join(root, '.gitignore')
        if os.path.exists(gi_path):
            try:
                with open(gi_path, 'r', encoding='utf-8', errors='replace') as f:
                    for line in f:
                        compiled = _gitignore_line_to_regex(line)
                        if compiled:
                            patterns.append(compiled)
            except OSError as e:
                log(f"Could not read .gitignore at {gi_path}: {e}", emoji="⚠️")
    return patterns


def generate_ascii_tree(paths, common_prefix):
    """Builds a visual ASCII tree representation from processed file paths."""
    tree_dict = {}
    for p in paths:
        rel = os.path.relpath(p, common_prefix)
        if rel == ".":
            continue
        parts = rel.split(os.sep)
        curr = tree_dict
        for part in parts:
            curr = curr.setdefault(part, {})

    def render_tree(d, prefix=""):
        lines = []
        keys = sorted(d.keys())
        for i, k in enumerate(keys):
            is_last = (i == len(keys) - 1)
            lines.append(prefix + ("└── " if is_last else "├── ") + k)
            if d[k]:
                lines.extend(render_tree(d[k], prefix + ("    " if is_last else "│   ")))
        return lines

    root_name = os.path.basename(common_prefix) or common_prefix
    return "\n".join([root_name] + render_tree(tree_dict))


def transform_content(content, minify=False, line_numbers=False):
    """Applies optional blank-line minification and line-number prefixing."""
    if not minify and not line_numbers:
        return content
    lines = content.splitlines()
    if minify:
        lines = [line.rstrip() for line in lines if line.strip()]
    if line_numbers:
        lines = [f"{i + 1:4d} | {line}" for i, line in enumerate(lines)]
    return "\n".join(lines)


# ─── Export Formatters ────────────────────────────────────────────────────────

class StreamExporter:
    def __init__(self, fmt, out_file):
        self.fmt = fmt
        self.out_file = out_file
        self.first_file = True

    def start(self):
        if self.fmt == 'json':
            self.out_file.write('{\n  "files": [\n')
        elif self.fmt == 'xml':
            self.out_file.write('<?xml version="1.0" encoding="UTF-8"?>\n<export>\n  <files>\n')
        elif self.fmt in ['yaml', 'yml']:
            self.out_file.write('files:\n')

    def write_file(self, fname, ext, folder, content, rel_path):
        if self.fmt == 'txt':
            self.out_file.write(f"{'=' * 162}\n{rel_path}\n--->\n\n{content}\n<---\n\n")
        elif self.fmt in ['md', 'markdown']:
            self.out_file.write(f"### File: `{rel_path}`\n\n```{ext}\n{content}")
            if not content.endswith('\n'):
                self.out_file.write("\n")
            self.out_file.write("```\n\n")
        elif self.fmt == 'json':
            if not self.first_file:
                self.out_file.write(',\n')
            obj = {"filename": fname, "extension": ext, "path": folder, "content": content}
            self.out_file.write("    " + json.dumps(obj).replace('\n', '\n    '))
        elif self.fmt == 'xml':
            safe_content = content.replace(']]>', ']]]]><![CDATA[>')
            self.out_file.write(f"    <file>\n      <filename>{fname}</filename>\n")
            self.out_file.write(f"      <extension>{ext}</extension>\n      <path>{folder}</path>\n")
            self.out_file.write(f"      <content><![CDATA[{safe_content}]]></content>\n    </file>\n")
        elif self.fmt in ['yaml', 'yml']:
            self.out_file.write(f"  - filename: {json.dumps(fname)}\n    extension: {json.dumps(ext)}\n")
            self.out_file.write(f"    path: {json.dumps(folder)}\n    content: |-\n")
            for line in content.splitlines():
                self.out_file.write(f"      {line}\n")
            self.out_file.write("\n")
        elif self.fmt == 'toml':
            self.out_file.write(f"[[files]]\nfilename = {json.dumps(fname)}\n")
            self.out_file.write(f"extension = {json.dumps(ext)}\npath = {json.dumps(folder)}\n")
            self.out_file.write(f"content = {json.dumps(content)}\n\n")
        self.first_file = False

    def end(self):
        if self.fmt == 'json':
            self.out_file.write('\n  ]\n}\n')
        elif self.fmt == 'xml':
            self.out_file.write('  </files>\n</export>\n')


# ─── File Scanning Engine ─────────────────────────────────────────────────────

class FileScanner:
    def __init__(self, filters):
        self.filters = filters
        self.exporters = {}

        # Global metrics
        self.g_fold = set()
        self.g_exts = defaultdict(int)
        self.g_rej = defaultdict(int)
        self.g_exc = defaultdict(int)
        self.g_tokens = defaultdict(int)
        self.g_bnd = defaultdict(lambda: {'min': float('inf'), 'max': 0})

        # Current chunk metrics
        self.c_fold = set()
        self.c_exts = defaultdict(int)
        self.c_rej = defaultdict(int)
        self.c_exc = defaultdict(int)
        self.c_bnd = defaultdict(lambda: {'min': float('inf'), 'max': 0})

    def _update_bounds(self, ext, sz):
        self.c_bnd[ext]['min'] = min(self.c_bnd[ext]['min'], sz)
        self.c_bnd[ext]['max'] = max(self.c_bnd[ext]['max'], sz)
        self.g_bnd[ext]['min'] = min(self.g_bnd[ext]['min'], sz)
        self.g_bnd[ext]['max'] = max(self.g_bnd[ext]['max'], sz)

    def _open_new_chunk(self, index, ext=""):
        if STDOUT_MODE:
            exporter = StreamExporter(OUTPUT_FORMAT, sys.stdout)
            exporter.start()
            return sys.stdout, exporter
        ext_part = f"_{ext}" if GROUP_BY_EXT and ext else ""
        out_filepath = os.path.join(DEST_DIR, f"{BASE_FILENAME}-{TIMESTAMP}{ext_part}_{index:02d}.{OUTPUT_FORMAT}")
        out_file = open(out_filepath, "w", encoding="utf-8")
        GENERATED_FILES["exports"].append(out_filepath)
        exporter = StreamExporter(OUTPUT_FORMAT, out_file)
        exporter.start()
        return out_file, exporter

    def _get_exporter(self, ext):
        ext_key = ext if GROUP_BY_EXT else "default"
        if ext_key not in self.exporters:
            out_file, exporter = self._open_new_chunk(1, ext_key if GROUP_BY_EXT else "")
            self.exporters[ext_key] = {'file': out_file, 'exporter': exporter, 'idx': 1}
        return self.exporters[ext_key]

    def _check_chunk_rotation(self, ext_key):
        if STDOUT_MODE:
            return
        exp_data = self.exporters[ext_key]
        out_file = exp_data['file']

        if MAX_OUTPUT_SIZE_BYTES > 0 and out_file.tell() >= MAX_OUTPUT_SIZE_BYTES:
            exp_data['exporter'].end()
            out_file.close()
            exp_data['idx'] += 1

            new_file, new_exporter = self._open_new_chunk(exp_data['idx'], ext_key if GROUP_BY_EXT else "")
            self.exporters[ext_key]['file'] = new_file
            self.exporters[ext_key]['exporter'] = new_exporter

            self.c_fold.clear()
            self.c_exts.clear()
            self.c_rej.clear()
            self.c_bnd.clear()
            self.c_exc.clear()

    def process_file(self, fp, rel_fp, file_name, abs_f):
        fname, ext_dot = os.path.splitext(file_name)
        ext = ext_dot.lstrip('.')

        if MAX_SIZE_BYTES > 0:
            try:
                sz = os.path.getsize(fp)
                if sz > MAX_SIZE_BYTES:
                    self.c_rej[ext] += 1
                    self.g_rej[ext] += 1
                    self._update_bounds(ext, sz)
                    return
            except OSError:
                return

        if not is_file_allowed(rel_fp, file_name, self.filters):
            self.c_exc[ext] += 1
            self.g_exc[ext] += 1
            return

        ext_key = ext if GROUP_BY_EXT else "default"
        exp_data = self._get_exporter(ext)
        self._check_chunk_rotation(ext_key)

        try:
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            content = transform_content(content, MINIFY_CONTENT, INJECT_LINE_NUMBERS)
            tokens = estimate_tokens(content)

            self.exporters[ext_key]['exporter'].write_file(fname, ext, abs_f, content, rel_path=rel_fp)

            self.c_exts[ext] += 1
            self.c_fold.add(abs_f)
            self.g_exts[ext] += 1
            self.g_fold.add(abs_f)
            self.g_tokens[ext] += tokens
            PROCESSED_MANIFEST.append(os.path.abspath(fp))
        except Exception as e:
            log(f"Failed to read {rel_fp}: {e}", emoji="⚠️")

    def run_scan(self):
        for source_path in DIRS_TO_PARSE:
            if os.path.isfile(source_path):
                abs_f = os.path.dirname(os.path.abspath(source_path))
                rel_fp = "./" + os.path.basename(source_path)
                self.process_file(source_path, rel_fp, os.path.basename(source_path), abs_f)

            elif os.path.isdir(source_path):
                for root, dirs, files in os.walk(source_path):
                    abs_f = os.path.abspath(root)
                    rel_root = "./" + os.path.relpath(root, source_path).replace("\\", "/")
                    if rel_root == "./.":
                        rel_root = "."
                    if self.filters['exc_paths']:
                        dirs[:] = [d for d in dirs if not matches_any(f"{rel_root}/{d}", self.filters['exc_paths'])]
                    for file in files:
                        fp = os.path.join(root, file)
                        rel_fp = f"{rel_root}/{file}"
                        self.process_file(fp, rel_fp, file, abs_f)

    def finalize(self):
        chunks = 0
        for exp_data in self.exporters.values():
            exp_data['exporter'].end()
            if not STDOUT_MODE:
                exp_data['file'].close()
            chunks += exp_data['idx']
        return (
            len(self.g_fold),
            dict(self.g_exts),
            dict(self.g_rej),
            dict(self.g_bnd),
            dict(self.g_exc),
            dict(self.g_tokens),
            chunks,
        )


# ─── Reporting & Manifest Generation ──────────────────────────────────────────

def create_tree_manifest():
    global DEST_DIR, TIMESTAMP, PROCESSED_MANIFEST, STDOUT_MODE
    if STDOUT_MODE or not PROCESSED_MANIFEST:
        return None
    try:
        common = os.path.commonpath(PROCESSED_MANIFEST)
        if os.path.isfile(common):
            common = os.path.dirname(common)

        root_node = {
            "name": os.path.basename(common) or common,
            "type": "directory",
            "absolute_path": common,
            "children": {}
        }

        for path in PROCESSED_MANIFEST:
            rel = os.path.relpath(path, common)
            if rel == ".":
                continue
            parts = rel.split(os.sep)
            current = root_node

            for i, part in enumerate(parts):
                if i == len(parts) - 1:
                    fname, ext_dot = os.path.splitext(part)
                    current["children"][part] = {
                        "name": fname, "extension": ext_dot.lstrip('.'),
                        "type": "file", "absolute_path": path
                    }
                else:
                    if part not in current["children"]:
                        current["children"][part] = {
                            "name": part, "type": "directory",
                            "absolute_path": os.path.join(current["absolute_path"], part), "children": {}
                        }
                    current = current["children"][part]

        tree_path = os.path.join(DEST_DIR, f"{BASE_FILENAME}-{TIMESTAMP}-tree.json")
        with open(tree_path, "w", encoding="utf-8") as f:
            json.dump({"timestamp": TIMESTAMP, "root": root_node}, f, indent=4)

        GENERATED_FILES["manifests"].append(tree_path)
        log(f"Tree manifest generated: {tree_path}", emoji="🌲")
        return tree_path
    except Exception as e:
        log(f"Tree manifest safely bypassed: {str(e)}", emoji="⚠️")
        return None


def create_ai_context_manifest():
    """Exports header text, AI instructions, and ASCII directory tree to a dedicated file."""
    global DEST_DIR, TIMESTAMP, PROCESSED_MANIFEST
    global HEADER_TEXT, INSTRUCTION_TEXT, GENERATE_ASCII_TREE, STDOUT_MODE

    if STDOUT_MODE or not any([HEADER_TEXT, INSTRUCTION_TEXT, GENERATE_ASCII_TREE]):
        return None

    context_path = os.path.join(DEST_DIR, f"{BASE_FILENAME}-{TIMESTAMP}-ai-context.md")
    try:
        with open(context_path, "w", encoding="utf-8") as f:
            f.write("# 🧠 AI Export Context & Instructions\n\n")
            if HEADER_TEXT:
                f.write("## 📝 Context Header\n")
                f.write(f"{HEADER_TEXT}\n\n")
            if INSTRUCTION_TEXT:
                f.write("## 🤖 AI Instructions\n")
                f.write(f"{INSTRUCTION_TEXT}\n\n")
            if GENERATE_ASCII_TREE and PROCESSED_MANIFEST:
                common = os.path.commonpath(PROCESSED_MANIFEST)
                if os.path.isfile(common):
                    common = os.path.dirname(common)
                tree_str = generate_ascii_tree(PROCESSED_MANIFEST, common)
                f.write("## 🌲 Directory Structure\n```text\n")
                f.write(f"{tree_str}\n```\n")

        GENERATED_FILES["manifests"].append(context_path)
        log(f"AI Context manifest generated: {context_path}", emoji="🧠")
        return context_path
    except Exception as e:
        log(f"AI Context manifest safely bypassed: {str(e)}", emoji="⚠️")
        return None


def create_json_report(config_data, results_data):
    global DEST_DIR, TIMESTAMP, STDOUT_MODE
    if STDOUT_MODE:
        return None
    report_path = os.path.join(DEST_DIR, f"{BASE_FILENAME}-{TIMESTAMP}-report.json")
    try:
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump({"timestamp": TIMESTAMP, "configuration": config_data, "results": results_data}, f, indent=4)
        GENERATED_FILES["reports"].append(report_path)
        log(f"JSON report generated: {report_path}", emoji="📝")
        return report_path
    except Exception as e:
        log(f"Failed to generate JSON report: {e}", emoji="❌")
        return None


# ─── Console Display Outputs ──────────────────────────────────────────────────

def show_help():
    samples = """
===================================================================================================
FILE EXPORTER SCRIPT - HELP & REFERENCE MANUAL (EXECUTION SAMPLES)
===================================================================================================

[SAMPLE 1] - Basic usage (Current directory to YAML):
  python3 files-exporter.py --src .

[SAMPLE 2] - Structured JSON Export with JSON tree manifest:
  python3 files-exporter.py --src ./src --format json --tree-view

[SAMPLE 3] - Markdown Export with dedicated AI context file (ASCII tree + header):
  python3 files-exporter.py --src ./src --format md --ascii-tree --header-text "Backend API"

[SAMPLE 4] - Token-optimized export (Minified, line-numbered, .gitignore aware):
  python3 files-exporter.py --src . --minify --line-numbers --use-gitignore

[SAMPLE 5] - Chunked payload extraction (500KB max per chunk) grouped by extension:
  python3 files-exporter.py --src ./src --max-chunk 500 --group-ext

[SAMPLE 6] - Pipe output directly to stdout / clipboard without writing files:
  python3 files-exporter.py --src ./src --format md --stdout
===================================================================================================
"""
    log(samples, add_ts=False, force_console=True)


def print_configuration(inc_paths, exc_paths, inc_ext, exc_ext, mode="standard"):
    global OUTPUT_FORMAT, MAX_SIZE_BYTES, MAX_OUTPUT_SIZE_BYTES, GENERATE_LOG_CONSOLE, GENERATE_LOG_FILE
    global GROUP_BY_EXT, GENERATE_TREE_VIEW, DIRS_TO_PARSE, DEST_DIR
    global HEADER_TEXT, INSTRUCTION_TEXT, GENERATE_ASCII_TREE, MINIFY_CONTENT, INJECT_LINE_NUMBERS, USE_GITIGNORE, STDOUT_MODE

    if STDOUT_MODE:
        return

    def format_list(val):
        if isinstance(val, str):
            return val.replace('\n', ', ')
        return ", ".join(val) if val else "(None)"

    config_msg = f"""
===================================================================================================
🚀 LAUNCHING PYTHON EXPORTER
===================================================================================================
⚙️  PARAMETERS:
  🚀 Mode          : {mode.upper()}
  📄 Format        : {OUTPUT_FORMAT.upper()}
  ⚖️  Max File Size : {MAX_SIZE_BYTES / 1024:.0f} KB
  📦 Max Chunk Size: {'Unlimited' if MAX_OUTPUT_SIZE_BYTES == 0 else f'{MAX_OUTPUT_SIZE_BYTES / 1024:.0f} KB'}
  📝 Log Console   : {'Yes' if GENERATE_LOG_CONSOLE else 'No'}
  📝 Log File      : {'Yes' if GENERATE_LOG_FILE else 'No'}
  🗂️  Group By Ext  : {'Yes' if GROUP_BY_EXT else 'No'}
  🌲 JSON Tree View: {'Yes' if GENERATE_TREE_VIEW else 'No'}
  📁 Source Dirs   : {', '.join(DIRS_TO_PARSE)}
  💾 Dest Dir      : {DEST_DIR}

🧠 AI & TRANSFORM OPTIONS:
  📜 Header / Inst : {'Yes' if (HEADER_TEXT or INSTRUCTION_TEXT) else 'No'}
  🌲 ASCII Tree    : {'Yes' if GENERATE_ASCII_TREE else 'No'}
  🧹 Minify Content: {'Yes' if MINIFY_CONTENT else 'No'}
  🔢 Line Numbers  : {'Yes' if INJECT_LINE_NUMBERS else 'No'}
  🛡️  Use Gitignore : {'Yes' if USE_GITIGNORE else 'No'}
"""
    if mode == "paths-export":
        config_msg += "\n🔍 FILTERS:\n  ⚠️  ALL REGEX FILTERS BYPASSED (paths-export mode)\n"
    else:
        config_msg += f"\n🔍 FILTERS:\n  ✅ Include Paths : {format_list(inc_paths)}\n  ❌ Exclude Paths : {format_list(exc_paths)}\n  🟢 Include Exts  : {format_list(inc_ext)}\n  🔴 Exclude Exts  : {format_list(exc_ext)}\n"

    config_msg += "---------------------------------------------------------------------------------------------------"
    log(config_msg, add_ts=False, force_console=True)


def print_terminal_report(folders_count, ext_counts, size_rej_counts, bounds, exc_counts, tokens_counts, chunks):
    global GENERATE_LOG_CONSOLE, STDOUT_MODE
    if STDOUT_MODE:
        return

    is_tty = GENERATE_LOG_CONSOLE
    cyan = "\033[96m" if is_tty else ""
    yellow = "\033[93m" if is_tty else ""
    red = "\033[91m" if is_tty else ""
    reset = "\033[0m" if is_tty else ""
    bold_yellow = "\033[1;93m" if is_tty else ""

    report_msg = f"\n{'='*114}\n📊 SCAN & EXPORT REPORT\n{'='*114}\n"
    report_msg += f"📁 Folders scanned: {folders_count}\n"
    report_msg += f"📚 Output files   : {chunks} chunk(s)\n\n📄 Files by Extension:\n"

    report_msg += f"{cyan}| {'Extension':<15} | {'Exported':<10} | {'Est. Tokens':<12} | {'Size Rejected':<35} | {'Excluded':<14} |{reset}\n"
    report_msg += f"|{'-'*17}|{'-'*12}|{'-'*14}|{'-'*37}|{'-'*16}|\n"

    all_exts = set(ext_counts.keys()) | set(size_rej_counts.keys()) | set(exc_counts.keys())
    sorted_exts = sorted(
        list(all_exts), key=lambda x: (ext_counts.get(x, 0), size_rej_counts.get(x, 0), exc_counts.get(x, 0)), reverse=True
    )

    for ext in sorted_exts:
        e_cnt, r_cnt, x_cnt = ext_counts.get(ext, 0), size_rej_counts.get(ext, 0), exc_counts.get(ext, 0)
        t_cnt = tokens_counts.get(ext, 0)
        e_str = f"{e_cnt}" if e_cnt > 0 else "-"
        t_str = f"{t_cnt:,}" if t_cnt > 0 else "-"
        x_str = f"{x_cnt}" if x_cnt > 0 else "-"
        rej_str = "-"

        if r_cnt > 0:
            rej_str = f"{r_cnt} (min: {format_size(bounds[ext]['min'])} / max: {format_size(bounds[ext]['max'])})"

        ext_display = (ext if ext else 'No Extension')[:15]
        c_rej = f"{yellow}{rej_str:<35}{reset}" if is_tty and r_cnt > 0 else f"{rej_str:<35}"
        c_exc = f"{red}{x_str:<14}{reset}" if is_tty and x_cnt > 0 else f"{x_str:<14}"

        if is_tty:
            if x_cnt > 0 and e_cnt == 0 and r_cnt == 0:
                report_msg += f"{red}| {ext_display:<15} | {e_str:<10} | {t_str:<12} | {rej_str:<35} | {x_str:<14} |{reset}\n"
            elif r_cnt > 0 and e_cnt == 0 and x_cnt == 0:
                report_msg += f"{yellow}| {ext_display:<15} | {e_str:<10} | {t_str:<12} | {rej_str:<35} | {x_str:<14} |{reset}\n"
            else:
                report_msg += f"| {ext_display:<15} | {e_str:<10} | {t_str:<12} | {c_rej} | {c_exc} |\n"
        else:
            report_msg += f"| {ext_display:<15} | {e_str:<10} | {t_str:<12} | {rej_str:<35} | {x_str:<14} |\n"

    report_msg += f"|{'-'*17}|{'-'*12}|{'-'*14}|{'-'*37}|{'-'*16}|\n"
    tot_e, tot_r, tot_x = sum(ext_counts.values()), sum(size_rej_counts.values()), sum(exc_counts.values())
    tot_t = sum(tokens_counts.values())

    t_e_val = f"{tot_e if tot_e else '-'}"
    t_t_val = f"{tot_t:,}" if tot_t else "-"
    t_r_val = f"{tot_r if tot_r else '-'}"
    t_x_val = f"{tot_x if tot_x else '-'}"

    c_t_r = f"{yellow}{t_r_val:<35}{reset}" if is_tty and tot_r > 0 else f"{t_r_val:<35}"
    c_t_x = f"{red}{t_x_val:<14}{reset}" if is_tty and tot_x > 0 else f"{t_x_val:<14}"

    report_msg += f"| {bold_yellow}{'Total':<15}{reset} | {t_e_val:<10} | {t_t_val:<12} | {c_t_r} | {c_t_x} |\n"
    report_msg += f"{'='*114}\n"
    log(report_msg, add_ts=False, force_console=True)


# ─── Command Line Arguments Parsing ───────────────────────────────────────────

def parse_arguments():
    parser = argparse.ArgumentParser(description="CLI tool for exporting files.")
    parser.add_argument("--mode", choices=["standard", "filter-check", "paths-export"], default="standard", help="Execution mode.")
    parser.add_argument("--paths-to-check", nargs="+", default=[], help="Paths to test in filter-check mode.")
    parser.add_argument("--src", nargs="+", default=HARDCODED_DEFAULTS['src'])
    parser.add_argument("--dest", default=HARDCODED_DEFAULTS['dest'])
    parser.add_argument("--base-filename", default="export")
    parser.add_argument("--format", default=HARDCODED_DEFAULTS['format'], help="yaml, json, toml, xml, txt, md, markdown")
    parser.add_argument("--max-file", type=float, default=HARDCODED_DEFAULTS['max_file'])
    parser.add_argument("--max-chunk", type=float, default=HARDCODED_DEFAULTS['max_chunk'])
    parser.add_argument("--inc-paths", default=HARDCODED_DEFAULTS['inc_paths'])
    parser.add_argument("--exc-paths", default=HARDCODED_DEFAULTS['exc_paths'])
    parser.add_argument("--inc-ext", default=HARDCODED_DEFAULTS['inc_ext'])
    parser.add_argument("--exc-ext", default=HARDCODED_DEFAULTS['exc_ext'])
    parser.add_argument("--group-ext", action="store_true", default=HARDCODED_DEFAULTS['group_ext'])
    parser.add_argument("--log-console", action="store_true", default=HARDCODED_DEFAULTS['log_console'])
    parser.add_argument("--log-file", action="store_true", default=HARDCODED_DEFAULTS['log_file'])
    parser.add_argument("--tree-view", action="store_true", default=HARDCODED_DEFAULTS['tree_view'])
    parser.add_argument("--show-help", action="store_true", help="Show detailed help with samples")

    # AI-Readiness arguments (all linked to HARDCODED_DEFAULTS, disabled by default)
    parser.add_argument("--stdout", action="store_true", default=HARDCODED_DEFAULTS['stdout'], help="Pipe exported content directly to stdout")
    parser.add_argument("--header-text", type=str, default=HARDCODED_DEFAULTS['header_text'], help="Custom context header exported to dedicated AI context manifest")
    parser.add_argument("--instruction-file", type=str, default=HARDCODED_DEFAULTS['instruction_file'], help="Path to instructions file exported to dedicated AI context manifest")
    parser.add_argument("--minify", action="store_true", default=HARDCODED_DEFAULTS['minify'], help="Strip blank lines and trailing whitespace")
    parser.add_argument("--line-numbers", action="store_true", default=HARDCODED_DEFAULTS['line_numbers'], help="Prefix each exported line with its line number")
    parser.add_argument("--use-gitignore", action="store_true", default=HARDCODED_DEFAULTS['use_gitignore'], help="Parse and apply .gitignore exclusion patterns")
    parser.add_argument("--ascii-tree", action="store_true", default=HARDCODED_DEFAULTS['ascii_tree'], help="Generate an ASCII directory tree into the dedicated AI context manifest")

    return parser.parse_args()


# ─── Execution Modes ──────────────────────────────────────────────────────────

def execute_filter_check(paths_to_check, filters):
    if not paths_to_check:
        print("No paths provided to check. Supply --paths-to-check.", file=sys.stderr)
        sys.exit(2)

    all_match = True
    for path in paths_to_check:
        filename = os.path.basename(path)
        rel_filepath = path.replace("\\", "/")

        is_allowed = is_file_allowed(rel_filepath, filename, filters)
        status = "MATCH" if is_allowed else "REJECTED"
        print(f"[{status}] -> {path}")

        if not is_allowed:
            all_match = False

    sys.exit(0 if all_match else 1)


def execute_standard_export(filters):
    log(f"\nStarting export (Format: {OUTPUT_FORMAT.upper()})", emoji="🚀")

    scanner = FileScanner(filters)
    scanner.run_scan()
    folders_cnt, ext_cnts, rej_cnts, g_bnd, exc_cnts, tokens_counts, chunks = scanner.finalize()

    print_terminal_report(folders_cnt, ext_cnts, rej_cnts, g_bnd, exc_cnts, tokens_counts, chunks)

    tree_path = create_tree_manifest() if GENERATE_TREE_VIEW else None
    ai_context_path = create_ai_context_manifest()

    config_data = {
        "source_dirs": DIRS_TO_PARSE,
        "dest_dir": DEST_DIR,
        "base_filename": BASE_FILENAME,
        "format": OUTPUT_FORMAT,
        "max_file_size_kb": MAX_SIZE_BYTES / 1024,
        "max_output_size_kb": MAX_OUTPUT_SIZE_BYTES / 1024,
        "generate_log_console": GENERATE_LOG_CONSOLE,
        "generate_log_file": GENERATE_LOG_FILE,
        "group_export_by_file_extension": GROUP_BY_EXT,
        "generate_tree_view": GENERATE_TREE_VIEW,
        "ai_features": {
            "header_text_provided": bool(HEADER_TEXT),
            "instruction_text_provided": bool(INSTRUCTION_TEXT),
            "generate_ascii_tree": GENERATE_ASCII_TREE,
            "minify_content": MINIFY_CONTENT,
            "inject_line_numbers": INJECT_LINE_NUMBERS,
            "use_gitignore": USE_GITIGNORE,
            "stdout_mode": STDOUT_MODE,
        },
        "filters": {
            "inc_paths": [p.pattern for p in filters['inc_paths']],
            "exc_paths": [p.pattern for p in filters['exc_paths']],
            "inc_ext": [p.pattern for p in filters['inc_ext']],
            "exclude_ext": [p.pattern for p in filters['exc_ext']],
        },
    }

    results_data = {
        "summary": {
            "folders_scanned": folders_cnt,
            "chunks_generated": chunks,
            "total_exported": sum(ext_cnts.values()),
            "total_size_rejected": sum(rej_cnts.values()),
            "total_regex_excluded": sum(exc_cnts.values()),
            "total_estimated_tokens": sum(tokens_counts.values()),
        },
        "metrics_per_extension": {
            ext: {
                "exported": ext_cnts.get(ext, 0),
                "estimated_tokens": tokens_counts.get(ext, 0),
                "size_rejected": {
                    "count": rej_cnts.get(ext, 0),
                    "min": format_size(g_bnd[ext]['min']) if rej_cnts.get(ext, 0) > 0 else "0KB",
                    "max": format_size(g_bnd[ext]['max']) if rej_cnts.get(ext, 0) > 0 else "0KB",
                },
                "regex_excluded": exc_cnts.get(ext, 0),
            }
            for ext in (set(ext_cnts.keys()) | set(rej_cnts.keys()) | set(exc_cnts.keys()))
        },
        "generated_files": GENERATED_FILES,
    }

    if tree_path:
        try:
            with open(tree_path, "r", encoding="utf-8") as f:
                results_data["tree_manifest"] = json.load(f)
        except Exception:
            pass

    if ai_context_path:
        results_data["ai_context_manifest_path"] = ai_context_path

    create_json_report(config_data, results_data)
    log("Export complete!", emoji="✅")
    log(f"Generated {chunks} file(s) in {DEST_DIR}", emoji="🎉")
    if not STDOUT_MODE:
        print(TIMESTAMP)


def main():
    global HARDCODED_DEFAULTS, DIRS_TO_PARSE, DEST_DIR, OUTPUT_FORMAT, MAX_SIZE_BYTES
    global MAX_OUTPUT_SIZE_BYTES, GROUP_BY_EXT, GENERATE_LOG_CONSOLE, GENERATE_LOG_FILE
    global GENERATE_TREE_VIEW, TIMESTAMP, LOG_FILE_HANDLE, BASE_FILENAME
    global HEADER_TEXT, INSTRUCTION_TEXT, MINIFY_CONTENT, INJECT_LINE_NUMBERS
    global USE_GITIGNORE, GENERATE_ASCII_TREE, STDOUT_MODE

    args = parse_arguments()

    if args.show_help:
        show_help()
        return

    STDOUT_MODE = args.stdout or args.dest == "-"
    HEADER_TEXT = args.header_text
    if args.instruction_file:
        if not os.path.exists(args.instruction_file):
            print(f"Instruction file not found: {args.instruction_file}", file=sys.stderr)
            sys.exit(2)
        with open(args.instruction_file, "r", encoding="utf-8") as f:
            INSTRUCTION_TEXT = f.read()

    MINIFY_CONTENT = args.minify
    INJECT_LINE_NUMBERS = args.line_numbers
    USE_GITIGNORE = args.use_gitignore
    GENERATE_ASCII_TREE = args.ascii_tree

    # 1. ─── Compile Filters Early ───
    filters = {
        'inc_paths': compile_regexes("INCLUDE_PATHS", args.inc_paths),
        'exc_paths': compile_regexes("EXCLUDE_PATHS", args.exc_paths),
        'inc_ext': compile_regexes("INCLUDE_FILE_EXTENSIONS", args.inc_ext),
        'exc_ext': compile_regexes("EXCLUDE_FILE_EXTENSIONS", args.exc_ext),
    }

    # 2. ─── Intercept Filter Check Mode Immediately ───
    if args.mode == "filter-check":
        try:
            execute_filter_check(args.paths_to_check, filters)
        except Exception as e:
            print(f"Treatment error during filter check: {e}", file=sys.stderr)
            sys.exit(2)
        return  # Exit immediately! No folders are created.

    # 3. ─── Process Core Variables (Only for Real Exports) ───
    split_srcs = []
    for src_item in args.src:
        if src_item:
            for path_part in re.split(r'[\n,;]', src_item):
                cleaned_part = path_part.strip().strip("'\"").strip()
                if cleaned_part:
                    split_srcs.append(cleaned_part)

    DIRS_TO_PARSE = [os.path.abspath(os.path.expanduser(d)) for d in split_srcs if d]

    if USE_GITIGNORE:
        filters['exc_paths'].extend(get_gitignore_filters(DIRS_TO_PARSE))

    DEST_DIR = os.path.abspath(os.path.expanduser(args.dest)) if not STDOUT_MODE else "."
    BASE_FILENAME = args.base_filename.strip() or "export"
    if (
        BASE_FILENAME in {".", ".."}
        or re.search(r'[\\/:*?"<>|\x00-\x1f]', BASE_FILENAME)
        or BASE_FILENAME.endswith((".", " "))
    ):
        print("Base filename contains characters unsupported by common filesystems.", file=sys.stderr)
        sys.exit(2)

    OUTPUT_FORMAT = args.format.lower()
    MAX_SIZE_BYTES = args.max_file * 1024
    MAX_OUTPUT_SIZE_BYTES = args.max_chunk * 1024
    GROUP_BY_EXT = args.group_ext
    GENERATE_LOG_CONSOLE = args.log_console
    GENERATE_LOG_FILE = args.log_file
    GENERATE_TREE_VIEW = args.tree_view

    TIMESTAMP = datetime.now().strftime('%Y-%m-%d_%H-%M-%S')

    if not STDOUT_MODE:
        os.makedirs(DEST_DIR, exist_ok=True)
        if GENERATE_LOG_FILE:
            LOG_FILE_PATH = os.path.join(DEST_DIR, f"{BASE_FILENAME}-{TIMESTAMP}.log")
            LOG_FILE_HANDLE = open(LOG_FILE_PATH, 'w', encoding='utf-8')
            GENERATED_FILES["logs"].append(LOG_FILE_PATH)

    # 4. ─── Dispatch Standard Export Modes ───
    if args.mode == "paths-export":
        print_configuration(args.inc_paths, args.exc_paths, args.inc_ext, args.exc_ext, mode=args.mode)

        # Inject empty filters to bypass all regex logic while preserving size limits
        empty_filters = {
            'inc_paths': [],
            'exc_paths': [],
            'inc_ext': [],
            'exc_ext': []
        }
        execute_standard_export(empty_filters)

    else:
        print_configuration(args.inc_paths, args.exc_paths, args.inc_ext, args.exc_ext, mode=args.mode)
        execute_standard_export(filters)


if __name__ == "__main__":
    try:
        main()
    finally:
        if LOG_FILE_HANDLE:
            LOG_FILE_HANDLE.close()
