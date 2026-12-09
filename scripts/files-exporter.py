#!/usr/bin/env python3
import argparse
import base64
import json
import os
import re
import sys
import zlib
from collections import defaultdict
from datetime import datetime, timezone
from xml.sax.saxutils import escape as xml_escape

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
INCLUDE_TIMESTAMP_IN_FILENAME = True
LOG_FILE_HANDLE = None
GENERATED_FILES = {"exports": [], "logs": [], "reports": [], "manifests": []}
PROCESSED_MANIFEST = []
EXCLUDED_MANIFEST = []
GITIGNORE_RAW_PATTERNS = []

# Anonymization & File-Splitting global state
ANONYMIZE_RULES = []
ANONYMIZE_MAP = {}
ANONYMIZE_REVERSE_CACHE = {}
ANONYMIZE_COUNTER = 0
ANONYMIZED_FILES_COUNT = 0

SPLIT_FILE_MAX_LINES = 0
SPLIT_FILE_MAX_BYTES = 0
SPLIT_FILE_PATTERN = None
SPLIT_FILES_REPORT = []

# Compression runs last on each final content part; files-importer.py reverses it before reverse-anonymization
COMPRESS_CONTENT = False
COMPRESSED_PARTS_COUNT = 0
COMPRESSION_SAVED_BYTES = 0

# AI-readiness global flags (all disabled by default via HARDCODED_DEFAULTS)
HEADER_TEXT = ""
INSTRUCTION_TEXT = ""
MINIFY_CONTENT = False
INJECT_LINE_NUMBERS = False
USE_GITIGNORE = False
GENERATE_ASCII_TREE = False
STDOUT_MODE = False
ENABLE_TOGGLED_CONFIG_IN_WORKSPACE = False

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
    'no_timestamp': False,
    'enable_toggled_config_in_workspace': False,
    'anonymize_rules': '',
    'compress': False,
    'split_file_max_lines': 0,
    'split_file_max_kb': 0.0,
    'split_file_pattern': '',
    'header_text': '',
    'instruction_file': '',
    'minify': False,
    'line_numbers': False,
    'use_gitignore': False,
    'ascii_tree': False,
    'stdout': False,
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

# ─── Minification Constants & Per-Extension Strip Rules ───────────────────────

EXTRA_SPACES = (" ", "\t", "\n", "\r")
_EXTRA_SPACES_STR = "".join(EXTRA_SPACES)
_EXTRA_SPACES_CLASS = "[" + re.escape(_EXTRA_SPACES_STR) + "]+"

STRIP_EXTRA_SPACES_XML = True
STRIP_EXTRA_SPACES_JSON = True
PYTHON_PRESERVE_STRINGS_AND_DOCSTRINGS = True

_C_STYLE_RE = re.compile(
    r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\')'
    r'|//[^\n]*'
    r'|/\*[\s\S]*?\*/'
)

_C_STYLE_BACKTICK_RE = re.compile(
    r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|`(?:\\.|[^`\\])*`)'
    r'|(?<=[=(:,\[!&|?{};\n])([ \t]*/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+/[gimsuvy]*)'
    r'|//[^\n]*'
    r'|/\*[\s\S]*?\*/'
)

_HASH_PRESERVE_ALL_RE = re.compile(
    r'("""(?:\\.|[^\\])*?"""|\'\'\'(?:\\.|[^\\])*?\'\'\'|"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\')'
    r'|#[^\n]*'
)

_HASH_STRIP_DOCSTRINGS_RE = re.compile(
    r'("(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\')'
    r'|"""(?:\\.|[^\\])*?"""|\'\'\'(?:\\.|[^\\])*?\'\'\''
    r'|#[^\n]*'
)

_HASH_ONLY_RE = re.compile(r'#[^\n]*')
_XML_COMMENT_RE = re.compile(r'(<!\[CDATA\[[\s\S]*?\]\]>)|<!--[\s\S]*?-->')
_XML_WS_BETWEEN_TAGS_RE = re.compile(r'>' + _EXTRA_SPACES_CLASS + r'<')

_SQL_COMMENT_RE = re.compile(
    r"('(?:''|[^'])*')"
    r'|--[^\n]*'
    r'|/\*[\s\S]*?\*/'
)

_JSON_EXTRA_SPACES_RE = re.compile(
    r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\')'
    r'|' + _EXTRA_SPACES_CLASS
)

_C_STYLE_RULE = {"mode": "c_style", "patterns": ("//", "/*...*/"), "support_backticks": False, "strip_extra_spaces": False}
_C_STYLE_BACKTICK_RULE = {"mode": "c_style", "patterns": ("//", "/*...*/"), "support_backticks": True, "strip_extra_spaces": False}
_PYTHON_RULE = {"mode": "hash", "patterns": ("#",), "preserve_strings": PYTHON_PRESERVE_STRINGS_AND_DOCSTRINGS, "preserve_docstrings": PYTHON_PRESERVE_STRINGS_AND_DOCSTRINGS, "strip_extra_spaces": False}
_HASH_RULE = {"mode": "hash", "patterns": ("#",), "preserve_strings": True, "preserve_docstrings": False, "strip_extra_spaces": False}
_XML_RULE = {"mode": "xml", "patterns": ("<!--...-->",), "strip_extra_spaces": STRIP_EXTRA_SPACES_XML}
_JSON_RULE = {"mode": "json", "patterns": (), "strip_extra_spaces": STRIP_EXTRA_SPACES_JSON}
_JSONC_RULE = {"mode": "c_style", "patterns": ("//", "/*...*/"), "support_backticks": False, "strip_extra_spaces": STRIP_EXTRA_SPACES_JSON}
_SQL_RULE = {"mode": "sql", "patterns": ("--", "/*...*/"), "strip_extra_spaces": False}

STRIP_PATTERNS_BY_EXTENSION = {
    "java": _C_STYLE_RULE, "kt": _C_STYLE_RULE, "kts": _C_STYLE_RULE, "scala": _C_STYLE_RULE, "groovy": _C_STYLE_RULE,
    "js": _C_STYLE_BACKTICK_RULE, "jsx": _C_STYLE_BACKTICK_RULE, "mjs": _C_STYLE_BACKTICK_RULE, "cjs": _C_STYLE_BACKTICK_RULE,
    "ts": _C_STYLE_BACKTICK_RULE, "tsx": _C_STYLE_BACKTICK_RULE,
    "c": _C_STYLE_RULE, "cpp": _C_STYLE_RULE, "cc": _C_STYLE_RULE, "cxx": _C_STYLE_RULE, "h": _C_STYLE_RULE, "hpp": _C_STYLE_RULE,
    "cs": _C_STYLE_RULE, "go": _C_STYLE_BACKTICK_RULE, "rs": _C_STYLE_RULE, "swift": _C_STYLE_RULE, "dart": _C_STYLE_RULE,
    "php": _C_STYLE_RULE, "css": _C_STYLE_RULE, "scss": _C_STYLE_RULE, "less": _C_STYLE_RULE,
    "py": _PYTHON_RULE, "pyw": _PYTHON_RULE, "pyx": _PYTHON_RULE,
    "sh": _HASH_RULE, "bash": _HASH_RULE, "zsh": _HASH_RULE, "rb": _HASH_RULE,
    "yaml": _HASH_RULE, "yml": _HASH_RULE, "toml": _HASH_RULE,
    "properties": _HASH_RULE, "prop": _HASH_RULE, "env": _HASH_RULE,
    "ini": _HASH_RULE, "cfg": _HASH_RULE, "conf": _HASH_RULE, "config": _HASH_RULE, "pl": _HASH_RULE, "r": _HASH_RULE,
    "xml": _XML_RULE, "xsd": _XML_RULE, "html": _XML_RULE, "htm": _XML_RULE, "svg": _XML_RULE,
    "vue": _XML_RULE, "svelte": _XML_RULE, "astro": _XML_RULE,
    "json": _JSON_RULE, "jsonc": _JSONC_RULE, "json5": _JSONC_RULE,
    "sql": _SQL_RULE,
}

# ─── Utility & Initialization Helpers ─────────────────────────────────────────

def _file_prefix():
    if INCLUDE_TIMESTAMP_IN_FILENAME:
        return f"{BASE_FILENAME}-{TIMESTAMP}"
    return BASE_FILENAME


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


def compile_anonymize_rules(raw_rules_json):
    if not raw_rules_json or not raw_rules_json.strip():
        return []
    try:
        parsed = json.loads(raw_rules_json)
        if not isinstance(parsed, list):
            return []
        compiled = []
        for idx, item in enumerate(parsed):
            if not isinstance(item, dict):
                continue
            pat = (item.get("pattern") or "").strip()
            if not pat:
                continue
            rep = (item.get("replacement") or f"ANON_{idx + 1}").strip()
            raw_exts = (item.get("extensions") or "").strip()
            ext_set = set()
            if raw_exts:
                for e in re.split(r'[,;\s]+', raw_exts):
                    cleaned = e.strip().lstrip('.').lower()
                    if cleaned:
                        ext_set.add(cleaned)
            compiled.append({
                "regex": re.compile(pat),
                "pattern": pat,
                "replacement": rep,
                "extensions": ext_set,
            })
        return compiled
    except Exception as e:
        log(f"Invalid anonymization rules: {e}", emoji="❗", force_console=True)
        sys.exit(2)


def apply_anonymization(content, ext=""):
    global ANONYMIZE_RULES, ANONYMIZE_MAP, ANONYMIZE_REVERSE_CACHE, ANONYMIZE_COUNTER
    if not ANONYMIZE_RULES:
        return content, False

    ext_lower = (ext or "").lower().lstrip('.')
    was_anonymized = False

    for rule in ANONYMIZE_RULES:
        if rule["extensions"] and ext_lower not in rule["extensions"]:
            continue

        def _replace(match):
            nonlocal was_anonymized
            global ANONYMIZE_COUNTER
            original = match.group(0)
            was_anonymized = True
            cache_key = (rule["replacement"], original)
            if cache_key in ANONYMIZE_REVERSE_CACHE:
                return ANONYMIZE_REVERSE_CACHE[cache_key]
            ANONYMIZE_COUNTER += 1
            token = f"__{rule['replacement']}_{ANONYMIZE_COUNTER:04d}__"
            ANONYMIZE_REVERSE_CACHE[cache_key] = token
            ANONYMIZE_MAP[token] = original
            return token

        content = rule["regex"].sub(_replace, content)

    return content, was_anonymized


def compress_content(content):
    """DEFLATE-compresses (ZIP's algorithm) and base64-encodes content only when that is smaller.
    Returns (payload, compressed); uncompressed content is returned unchanged so the flag stays accurate.
    """
    raw = content.encode("utf-8")
    encoded = base64.b64encode(zlib.compress(raw, 9)).decode("ascii")
    if len(encoded) >= len(raw):
        return content, False
    return encoded, True


def split_file_content(content):
    parts = [content]
    reasons = []

    if SPLIT_FILE_PATTERN is not None:
        pattern_parts = []
        for chunk in parts:
            lines = chunk.splitlines(keepends=True)
            if not lines:
                pattern_parts.append(chunk)
                continue
            current = []
            for idx, line in enumerate(lines):
                if idx > 0 and SPLIT_FILE_PATTERN.search(line):
                    pattern_parts.append("".join(current))
                    current = [line]
                else:
                    current.append(line)
            if current:
                pattern_parts.append("".join(current))
        if len(pattern_parts) > len(parts):
            reasons.append("pattern")
        parts = pattern_parts

    if SPLIT_FILE_MAX_LINES > 0:
        line_parts = []
        for chunk in parts:
            lines = chunk.splitlines(keepends=True)
            if len(lines) <= SPLIT_FILE_MAX_LINES:
                line_parts.append(chunk)
            else:
                for i in range(0, len(lines), SPLIT_FILE_MAX_LINES):
                    line_parts.append("".join(lines[i:i + SPLIT_FILE_MAX_LINES]))
        if len(line_parts) > len(parts):
            reasons.append("line_count")
        parts = line_parts

    effective_max_bytes = SPLIT_FILE_MAX_BYTES
    if effective_max_bytes <= 0 and MAX_OUTPUT_SIZE_BYTES > 0:
        effective_max_bytes = MAX_OUTPUT_SIZE_BYTES

    if effective_max_bytes > 0:
        size_parts = []
        for chunk in parts:
            if len(chunk.encode("utf-8")) <= effective_max_bytes:
                size_parts.append(chunk)
                continue
            lines = chunk.splitlines(keepends=True)
            current = []
            current_bytes = 0
            for line in lines:
                line_bytes = len(line.encode("utf-8"))
                if current and (current_bytes + line_bytes) > effective_max_bytes:
                    size_parts.append("".join(current))
                    current = [line]
                    current_bytes = line_bytes
                else:
                    current.append(line)
                    current_bytes += line_bytes
            if current:
                size_parts.append("".join(current))
        if len(size_parts) > len(parts):
            reasons.append("size")
        parts = size_parts

    return parts, reasons


def format_size(num_bytes):
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f}MB"
    return f"{num_bytes / 1024:.1f}KB"


def estimate_tokens(content):
    return len(content) // 4


def matches_any(text, compiled_regexes):
    if not compiled_regexes:
        return False
    return any(r.search(text) for r in compiled_regexes)


def is_directory_excluded(dir_path, exc_paths):
    if not exc_paths:
        return False
    norm_dir = os.path.abspath(dir_path).replace("\\", "/").rstrip("/")
    return matches_any(norm_dir, exc_paths) or matches_any(f"{norm_dir}/", exc_paths)


def is_file_allowed(match_path, filename, filters):
    if filters['inc_paths'] and not matches_any(match_path, filters['inc_paths']):
        return False
    if filters['exc_paths'] and matches_any(match_path, filters['exc_paths']):
        return False
    if filters['inc_ext'] and not matches_any(filename, filters['inc_ext']):
        return False
    if filters['exc_ext'] and matches_any(filename, filters['exc_ext']):
        return False
    return True


def _gitignore_line_to_regex(raw_line, base_dir=None):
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
    if anchored or has_slash:
        if base_dir:
            norm_base = os.path.abspath(base_dir).replace("\\", "/").rstrip("/")
            prefix = r'(?:^\./|^' + re.escape(norm_base) + r'/)'
        else:
            prefix = r'^\./'
    else:
        prefix = r'(?:^\./|.*/)'
    suffix = r'(?:/.*)?$'
    return re.compile(prefix + pattern_body + suffix)


def get_gitignore_filters(source_dirs):
    global GITIGNORE_RAW_PATTERNS
    patterns = []
    raw_lines = []
    seen_raw = set()
    seen_files = set()

    for src in source_dirs:
        current = os.path.abspath(src if os.path.isdir(src) else os.path.dirname(src))
        while current:
            gi_path = os.path.join(current, '.gitignore')
            if gi_path not in seen_files and os.path.isfile(gi_path):
                seen_files.add(gi_path)
                try:
                    with open(gi_path, 'r', encoding='utf-8', errors='replace') as f:
                        for line in f:
                            stripped = line.strip()
                            compiled = _gitignore_line_to_regex(line, base_dir=current)
                            if compiled:
                                patterns.append(compiled)
                                if stripped and stripped not in seen_raw:
                                    seen_raw.add(stripped)
                                    raw_lines.append(stripped)
                except OSError as e:
                    log(f"Could not read .gitignore at {gi_path}: {e}", emoji="⚠️")

            if os.path.exists(os.path.join(current, '.git')):
                break
            parent = os.path.dirname(current)
            if parent == current:
                break
            current = parent

    GITIGNORE_RAW_PATTERNS = raw_lines
    return patterns


def generate_ascii_tree(paths, common_prefix):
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


def _keep_group1(match):
    return match.group(1) or ""


def _keep_c_backtick(match):
    if match.group(1) is not None:
        return match.group(1)
    if match.group(2) is not None:
        return match.group(2)
    return ""


def _strip_c_style_comments(content, support_backticks=False):
    if support_backticks:
        return _C_STYLE_BACKTICK_RE.sub(_keep_c_backtick, content)
    return _C_STYLE_RE.sub(_keep_group1, content)


def _strip_hash_comments(content, preserve_strings=True, preserve_docstrings=True):
    if not preserve_strings:
        return _HASH_ONLY_RE.sub("", content)
    if preserve_docstrings:
        return _HASH_PRESERVE_ALL_RE.sub(_keep_group1, content)
    return _HASH_STRIP_DOCSTRINGS_RE.sub(_keep_group1, content)


def _strip_sql_comments(content):
    return _SQL_COMMENT_RE.sub(_keep_group1, content)


def _strip_extra_spaces_json(content):
    try:
        parsed = json.loads(content)
        return json.dumps(parsed, ensure_ascii=False, separators=(",", ":"))
    except Exception:
        return _JSON_EXTRA_SPACES_RE.sub(_keep_group1, content)


def _strip_extra_spaces_xml(content):
    return _XML_WS_BETWEEN_TAGS_RE.sub("><", content).strip(_EXTRA_SPACES_STR)


def strip_content_by_extension(content, ext=""):
    ext_lower = (ext or "").lower().lstrip('.')
    rule = STRIP_PATTERNS_BY_EXTENSION.get(ext_lower)
    if not rule:
        return content

    mode = rule.get("mode")
    if mode == "c_style":
        content = _strip_c_style_comments(content, support_backticks=rule.get("support_backticks", False))
    elif mode == "hash":
        content = _strip_hash_comments(
            content,
            preserve_strings=rule.get("preserve_strings", True),
            preserve_docstrings=rule.get("preserve_docstrings", True),
        )
    elif mode == "xml":
        content = _XML_COMMENT_RE.sub(_keep_group1, content)
    elif mode == "sql":
        content = _strip_sql_comments(content)

    if rule.get("strip_extra_spaces"):
        if mode == "xml":
            content = _strip_extra_spaces_xml(content)
        elif mode in ("json", "c_style") and ext_lower in ("json", "jsonc", "json5"):
            content = _strip_extra_spaces_json(content)

    return content


def transform_content(content, minify=False, line_numbers=False, ext=""):
    if not minify and not line_numbers:
        return content
    if minify:
        content = strip_content_by_extension(content, ext)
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

    def write_file(self, fname, ext, folder, content, rel_path, anonymized=False, part_index=None, total_parts=None, compressed=False):
        part_suffix = f" [part {part_index}/{total_parts}]" if (part_index and total_parts and total_parts > 1) else ""
        anon_suffix = " [anonymized]" if anonymized else ""
        comp_suffix = " [compressed]" if compressed else ""

        if self.fmt == 'txt':
            self.out_file.write(f"{'=' * 162}\n{rel_path}{part_suffix}{anon_suffix}{comp_suffix}\n--->\n\n{content}\n<---\n\n")
        elif self.fmt in ['md', 'markdown']:
            self.out_file.write(f"### File: `{rel_path}`{part_suffix}{anon_suffix}{comp_suffix}\n\n```{ext}\n{content}")
            if not content.endswith('\n'):
                self.out_file.write("\n")
            self.out_file.write("```\n\n")
        elif self.fmt == 'json':
            if not self.first_file:
                self.out_file.write(',\n')
            obj = {"filename": fname, "extension": ext, "path": folder, "anonymized": bool(anonymized), "compressed": bool(compressed)}
            if part_index is not None and total_parts is not None and total_parts > 1:
                obj["part_index"] = part_index
                obj["total_parts"] = total_parts
            obj["content"] = content
            self.out_file.write("    " + json.dumps(obj).replace('\n', '\n    '))
        elif self.fmt == 'xml':
            safe_content = content.replace(']]>', ']]]]><![CDATA[>')
            safe_fname = xml_escape(fname)
            safe_ext = xml_escape(ext)
            safe_folder = xml_escape(folder)
            self.out_file.write(f"    <file>\n      <filename>{safe_fname}</filename>\n")
            self.out_file.write(f"      <extension>{safe_ext}</extension>\n      <path>{safe_folder}</path>\n")
            self.out_file.write(f"      <anonymized>{'true' if anonymized else 'false'}</anonymized>\n")
            self.out_file.write(f"      <compressed>{'true' if compressed else 'false'}</compressed>\n")
            if part_index is not None and total_parts is not None and total_parts > 1:
                self.out_file.write(f"      <part_index>{part_index}</part_index>\n      <total_parts>{total_parts}</total_parts>\n")
            self.out_file.write(f"      <content><![CDATA[{safe_content}]]></content>\n    </file>\n")
        elif self.fmt in ['yaml', 'yml']:
            self.out_file.write(f"  - filename: {json.dumps(fname)}\n    extension: {json.dumps(ext)}\n")
            self.out_file.write(f"    path: {json.dumps(folder)}\n")
            self.out_file.write(f"    anonymized: {'true' if anonymized else 'false'}\n")
            self.out_file.write(f"    compressed: {'true' if compressed else 'false'}\n")
            if part_index is not None and total_parts is not None and total_parts > 1:
                self.out_file.write(f"    part_index: {part_index}\n    total_parts: {total_parts}\n")
            self.out_file.write("    content: |-\n")
            for line in content.splitlines():
                self.out_file.write(f"      {line}\n")
            self.out_file.write("\n")
        elif self.fmt == 'toml':
            self.out_file.write(f"[[files]]\nfilename = {json.dumps(fname)}\n")
            self.out_file.write(f"extension = {json.dumps(ext)}\npath = {json.dumps(folder)}\n")
            self.out_file.write(f"anonymized = {'true' if anonymized else 'false'}\n")
            self.out_file.write(f"compressed = {'true' if compressed else 'false'}\n")
            if part_index is not None and total_parts is not None and total_parts > 1:
                self.out_file.write(f"part_index = {part_index}\ntotal_parts = {total_parts}\n")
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
        self.visited_realpaths = set()

        self.g_fold = set()
        self.g_exts = defaultdict(int)
        self.g_rej = defaultdict(int)
        self.g_exc = defaultdict(int)
        self.g_tokens = defaultdict(int)
        self.g_bnd = defaultdict(lambda: {'min': float('inf'), 'max': 0})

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
        out_filepath = os.path.join(DEST_DIR, f"{_file_prefix()}{ext_part}_{index:02d}.{OUTPUT_FORMAT}")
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

    def process_file(self, fp, rel_fp, file_name, abs_f, match_path=None):
        global ANONYMIZED_FILES_COUNT, SPLIT_FILES_REPORT, COMPRESSED_PARTS_COUNT, COMPRESSION_SAVED_BYTES
        real_fp = os.path.realpath(fp)
        if real_fp in self.visited_realpaths:
            return
        self.visited_realpaths.add(real_fp)

        fname, ext_dot = os.path.splitext(file_name)
        ext = ext_dot.lstrip('.')

        path_to_match = match_path if match_path is not None else os.path.abspath(fp).replace("\\", "/")
        if not is_file_allowed(path_to_match, file_name, self.filters):
            self.c_exc[ext] += 1
            self.g_exc[ext] += 1
            EXCLUDED_MANIFEST.append({"path": os.path.abspath(fp), "type": "file", "reason": "filter"})
            return

        if MAX_SIZE_BYTES > 0:
            try:
                sz = os.path.getsize(fp)
                if sz > MAX_SIZE_BYTES:
                    self.c_rej[ext] += 1
                    self.g_rej[ext] += 1
                    self._update_bounds(ext, sz)
                    EXCLUDED_MANIFEST.append({"path": os.path.abspath(fp), "type": "file", "reason": "size"})
                    return
            except OSError:
                return

        ext_key = ext if GROUP_BY_EXT else "default"
        self._get_exporter(ext)

        try:
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            content = transform_content(content, MINIFY_CONTENT, INJECT_LINE_NUMBERS, ext=ext)
            content, is_anonymized = apply_anonymization(content, ext=ext)
            if is_anonymized:
                ANONYMIZED_FILES_COUNT += 1

            parts, split_reasons = split_file_content(content)
            total_parts = len(parts)
            if total_parts > 1:
                SPLIT_FILES_REPORT.append({
                    "file": rel_fp,
                    "absolute_path": os.path.abspath(fp),
                    "parts": total_parts,
                    "reasons": split_reasons,
                })

            total_file_tokens = 0
            for part_idx, part_content in enumerate(parts, start=1):
                self._check_chunk_rotation(ext_key)
                total_file_tokens += estimate_tokens(part_content)
                written_content, is_compressed = part_content, False
                if COMPRESS_CONTENT:
                    written_content, is_compressed = compress_content(part_content)
                    if is_compressed:
                        COMPRESSED_PARTS_COUNT += 1
                        COMPRESSION_SAVED_BYTES += len(part_content.encode("utf-8")) - len(written_content)
                self.exporters[ext_key]['exporter'].write_file(
                    fname,
                    ext,
                    abs_f,
                    written_content,
                    rel_path=rel_fp,
                    anonymized=is_anonymized,
                    part_index=part_idx if total_parts > 1 else None,
                    total_parts=total_parts if total_parts > 1 else None,
                    compressed=is_compressed,
                )

            self.c_exts[ext] += 1
            self.c_fold.add(abs_f)
            self.g_exts[ext] += 1
            self.g_fold.add(abs_f)
            self.g_tokens[ext] += total_file_tokens
            PROCESSED_MANIFEST.append(os.path.abspath(fp))
        except Exception as e:
            log(f"Failed to read {rel_fp}: {e}", emoji="⚠️")

    def run_scan(self):
        for source_path in DIRS_TO_PARSE:
            if os.path.isfile(source_path):
                abs_fp = os.path.abspath(source_path)
                abs_f = os.path.dirname(abs_fp)
                rel_fp = "./" + os.path.basename(source_path)
                self.process_file(
                    source_path,
                    rel_fp,
                    os.path.basename(source_path),
                    abs_f,
                    match_path=abs_fp.replace("\\", "/"),
                )

            elif os.path.isdir(source_path):
                if is_directory_excluded(source_path, self.filters['exc_paths']):
                    EXCLUDED_MANIFEST.append({
                        "path": os.path.abspath(source_path),
                        "type": "directory",
                        "reason": "filter",
                    })
                    continue

                for root, dirs, files in os.walk(source_path):
                    abs_f = os.path.abspath(root)
                    rel_root = "./" + os.path.relpath(root, source_path).replace("\\", "/")
                    if rel_root == "./.":
                        rel_root = "."
                    if self.filters['exc_paths']:
                        kept_dirs = []
                        for d in dirs:
                            abs_sub = os.path.abspath(os.path.join(root, d))
                            if is_directory_excluded(abs_sub, self.filters['exc_paths']):
                                EXCLUDED_MANIFEST.append({
                                    "path": abs_sub,
                                    "type": "directory",
                                    "reason": "filter",
                                })
                            else:
                                kept_dirs.append(d)
                        dirs[:] = kept_dirs
                    for file in files:
                        fp = os.path.join(root, file)
                        rel_fp = f"{rel_root}/{file}"
                        abs_fp_norm = os.path.abspath(fp).replace("\\", "/")
                        self.process_file(fp, rel_fp, file, abs_f, match_path=abs_fp_norm)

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

def _build_tree_structure(entries):
    """Builds a hierarchical directory/file tree dict from a list of {path, type} dicts."""
    all_paths = [e["path"] for e in entries]
    common = os.path.commonpath(all_paths)
    if os.path.isfile(common):
        common = os.path.dirname(common)

    root_node = {
        "name": os.path.basename(common) or common,
        "type": "directory",
        "absolute_path": common,
        "children": {}
    }

    for entry in entries:
        p = entry["path"]
        entry_type = entry.get("type", "file")
        rel = os.path.relpath(p, common)
        if rel == ".":
            if entry.get("reason"):
                root_node["reason"] = entry["reason"]
            continue
        parts = rel.split(os.sep)
        current = root_node

        for i, part in enumerate(parts):
            is_last = (i == len(parts) - 1)
            if is_last and entry_type == "file":
                fname, ext_dot = os.path.splitext(part)
                try:
                    size_bytes = os.path.getsize(p) if os.path.exists(p) else 0
                except OSError:
                    size_bytes = 0
                file_node = {
                    "name": fname,
                    "extension": ext_dot.lstrip('.'),
                    "type": "file",
                    "absolute_path": p,
                    "size_bytes": size_bytes,
                }
                if entry.get("reason"):
                    file_node["reason"] = entry["reason"]
                current["children"][part] = file_node
            else:
                if part not in current["children"]:
                    current["children"][part] = {
                        "name": part,
                        "type": "directory",
                        "absolute_path": os.path.join(current["absolute_path"], part),
                        "children": {},
                    }
                current = current["children"][part]
                if is_last and entry.get("reason"):
                    current["reason"] = entry["reason"]

    return root_node


def create_anonymization_map_file():
    global DEST_DIR, TIMESTAMP, ANONYMIZE_MAP, STDOUT_MODE
    if STDOUT_MODE or not ANONYMIZE_MAP:
        return None
    map_path = os.path.join(DEST_DIR, f"{_file_prefix()}-anonymization-map.json")
    try:
        with open(map_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "timestamp": TIMESTAMP,
                    "total_replacements": len(ANONYMIZE_MAP),
                    "anonymized_files_count": ANONYMIZED_FILES_COUNT,
                    "mappings": ANONYMIZE_MAP,
                },
                f,
                indent=4,
                ensure_ascii=False,
            )
        GENERATED_FILES["manifests"].append(map_path)
        log(f"Anonymization map generated: {map_path}", emoji="🔒")
        return map_path
    except Exception as e:
        log(f"Failed to write anonymization map: {e}", emoji="⚠️")
        return None


def create_tree_manifest():
    """Generates exported-tree.json describing all exported files."""
    global DEST_DIR, TIMESTAMP, PROCESSED_MANIFEST, STDOUT_MODE
    if STDOUT_MODE or not PROCESSED_MANIFEST:
        return None
    try:
        entries = [{"path": p, "type": "file"} for p in PROCESSED_MANIFEST]
        root_node = _build_tree_structure(entries)
        tree_path = os.path.join(DEST_DIR, f"{_file_prefix()}-exported-tree.json")
        with open(tree_path, "w", encoding="utf-8") as f:
            json.dump({"timestamp": TIMESTAMP, "root": root_node}, f, indent=4)

        GENERATED_FILES["manifests"].append(tree_path)
        log(f"Exported tree manifest generated: {tree_path}", emoji="🌲")
        return tree_path
    except Exception as e:
        log(f"Exported tree manifest safely bypassed: {str(e)}", emoji="⚠️")
        return None


def create_excluded_tree_manifest():
    """Generates excluded-tree.json describing all excluded files and pruned folders."""
    global DEST_DIR, TIMESTAMP, EXCLUDED_MANIFEST, STDOUT_MODE
    if STDOUT_MODE or not EXCLUDED_MANIFEST:
        return None
    try:
        root_node = _build_tree_structure(EXCLUDED_MANIFEST)
        tree_path = os.path.join(DEST_DIR, f"{_file_prefix()}-excluded-tree.json")
        with open(tree_path, "w", encoding="utf-8") as f:
            json.dump({"timestamp": TIMESTAMP, "root": root_node}, f, indent=4)

        GENERATED_FILES["manifests"].append(tree_path)
        log(f"Excluded tree manifest generated: {tree_path}", emoji="🚫")
        return tree_path
    except Exception as e:
        log(f"Excluded tree manifest safely bypassed: {str(e)}", emoji="⚠️")
        return None


def create_ai_context_manifest():
    global DEST_DIR, TIMESTAMP, PROCESSED_MANIFEST
    global HEADER_TEXT, INSTRUCTION_TEXT, GENERATE_ASCII_TREE, STDOUT_MODE

    if STDOUT_MODE or not any([HEADER_TEXT, INSTRUCTION_TEXT, GENERATE_ASCII_TREE]):
        return None

    context_path = os.path.join(DEST_DIR, f"{_file_prefix()}-ai-context.md")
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
    report_path = os.path.join(DEST_DIR, f"{_file_prefix()}-report.json")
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
  🔒 Anonymize     : {f'{len(ANONYMIZE_RULES)} rule(s)' if ANONYMIZE_RULES else 'No'}
  📦 Compress      : {'Yes' if COMPRESS_CONTENT else 'No'}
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
    parser.add_argument("--no-timestamp", action="store_true", default=HARDCODED_DEFAULTS['no_timestamp'], help="Omit timestamp from generated filenames while keeping it in report metadata")
    parser.add_argument("--enable-toggled-config-in-workspace", action="store_true", default=HARDCODED_DEFAULTS['enable_toggled_config_in_workspace'], help="Mark this export as removable/reintegrable via workspace toggle controls")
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

    parser.add_argument("--anonymize-rules", type=str, default=HARDCODED_DEFAULTS['anonymize_rules'], help="JSON array of anonymization rules [{pattern, replacement, extensions}]")
    parser.add_argument("--split-file-max-lines", type=int, default=HARDCODED_DEFAULTS['split_file_max_lines'], help="Split individual file content into parts exceeding this line count (0 = disabled)")
    parser.add_argument("--split-file-max-kb", type=float, default=HARDCODED_DEFAULTS['split_file_max_kb'], help="Split individual file content into parts exceeding this size in KB (0 = disabled)")
    parser.add_argument("--split-file-pattern", type=str, default=HARDCODED_DEFAULTS['split_file_pattern'], help="Regex pattern to split individual file content on matching lines")
    parser.add_argument("--compress", action="store_true", default=HARDCODED_DEFAULTS['compress'], help="DEFLATE-compress each exported content part as base64 when smaller (restored by files-importer.py)")

    parser.add_argument("--stdout", action="store_true", default=HARDCODED_DEFAULTS['stdout'], help="Pipe exported content directly to stdout")
    parser.add_argument("--header-text", type=str, default=HARDCODED_DEFAULTS['header_text'], help="Custom context header exported to dedicated AI context manifest")
    parser.add_argument("--instruction-file", type=str, default=HARDCODED_DEFAULTS['instruction_file'], help="Path to instructions file exported to dedicated AI context manifest")
    parser.add_argument("--minify", action="store_true", default=HARDCODED_DEFAULTS['minify'], help="Strip comments, blank lines, trailing whitespace, and configured extra spaces")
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
    excluded_tree_path = create_excluded_tree_manifest() if GENERATE_TREE_VIEW else None
    ai_context_path = create_ai_context_manifest()
    anon_map_path = create_anonymization_map_file()

    filters_report = {
        "inc_paths": [p.pattern for p in filters['inc_paths']],
        "exc_paths": [p.pattern for p in filters['exc_paths']],
        "inc_ext": [p.pattern for p in filters['inc_ext']],
        "exclude_ext": [p.pattern for p in filters['exc_ext']],
    }
    if USE_GITIGNORE:
        filters_report["gitignore"] = list(GITIGNORE_RAW_PATTERNS)

    config_data = {
        "source_dirs": DIRS_TO_PARSE,
        "dest_dir": DEST_DIR,
        "base_filename": BASE_FILENAME,
        "include_timestamp_in_filename": INCLUDE_TIMESTAMP_IN_FILENAME,
        "enable_toggled_config_in_workspace": ENABLE_TOGGLED_CONFIG_IN_WORKSPACE,
        "format": OUTPUT_FORMAT,
        "max_file_size_kb": MAX_SIZE_BYTES / 1024,
        "max_output_size_kb": MAX_OUTPUT_SIZE_BYTES / 1024,
        "generate_log_console": GENERATE_LOG_CONSOLE,
        "generate_log_file": GENERATE_LOG_FILE,
        "group_export_by_file_extension": GROUP_BY_EXT,
        "generate_tree_view": GENERATE_TREE_VIEW,
        "anonymization": {
            "enabled": bool(ANONYMIZE_RULES),
            "rules_count": len(ANONYMIZE_RULES),
            "map_file": anon_map_path,
        },
        "compression": {
            "enabled": COMPRESS_CONTENT,
            "algorithm": "deflate",
            "encoding": "base64",
        },
        "ai_features": {
            "header_text_provided": bool(HEADER_TEXT),
            "instruction_text_provided": bool(INSTRUCTION_TEXT),
            "generate_ascii_tree": GENERATE_ASCII_TREE,
            "minify_content": MINIFY_CONTENT,
            "inject_line_numbers": INJECT_LINE_NUMBERS,
            "use_gitignore": USE_GITIGNORE,
            "stdout_mode": STDOUT_MODE,
        },
        "filters": filters_report,
    }

    results_data = {
        "summary": {
            "folders_scanned": folders_cnt,
            "chunks_generated": chunks,
            "total_exported": sum(ext_cnts.values()),
            "total_size_rejected": sum(rej_cnts.values()),
            "total_regex_excluded": sum(exc_cnts.values()),
            "total_estimated_tokens": sum(tokens_counts.values()),
            "total_anonymized_files": ANONYMIZED_FILES_COUNT,
            "total_compressed_parts": COMPRESSED_PARTS_COUNT,
            "total_compression_saved_bytes": COMPRESSION_SAVED_BYTES,
            "total_split_files": len(SPLIT_FILES_REPORT),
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
        "split_files": SPLIT_FILES_REPORT,
        "generated_files": GENERATED_FILES,
    }

    if tree_path:
        try:
            with open(tree_path, "r", encoding="utf-8") as f:
                results_data["tree_manifest"] = json.load(f)
        except Exception:
            pass

    if excluded_tree_path:
        try:
            with open(excluded_tree_path, "r", encoding="utf-8") as f:
                results_data["excluded_tree_manifest"] = json.load(f)
        except Exception:
            pass

    if ai_context_path:
        results_data["ai_context_manifest_path"] = ai_context_path

    if anon_map_path:
        results_data["anonymization_map_path"] = anon_map_path

    create_json_report(config_data, results_data)
    log("Export complete!", emoji="✅")
    log(f"Generated {chunks} file(s) in {DEST_DIR}", emoji="🎉")
    if not STDOUT_MODE:
        print(TIMESTAMP)


def main():
    global HARDCODED_DEFAULTS, DIRS_TO_PARSE, DEST_DIR, OUTPUT_FORMAT, MAX_SIZE_BYTES
    global MAX_OUTPUT_SIZE_BYTES, GROUP_BY_EXT, GENERATE_LOG_CONSOLE, GENERATE_LOG_FILE
    global GENERATE_TREE_VIEW, TIMESTAMP, LOG_FILE_HANDLE, BASE_FILENAME
    global INCLUDE_TIMESTAMP_IN_FILENAME, GITIGNORE_RAW_PATTERNS
    global PROCESSED_MANIFEST, EXCLUDED_MANIFEST
    global ANONYMIZE_RULES, ANONYMIZE_MAP, ANONYMIZE_REVERSE_CACHE, ANONYMIZE_COUNTER, ANONYMIZED_FILES_COUNT
    global SPLIT_FILE_MAX_LINES, SPLIT_FILE_MAX_BYTES, SPLIT_FILE_PATTERN, SPLIT_FILES_REPORT
    global COMPRESS_CONTENT, COMPRESSED_PARTS_COUNT, COMPRESSION_SAVED_BYTES
    global HEADER_TEXT, INSTRUCTION_TEXT, MINIFY_CONTENT, INJECT_LINE_NUMBERS
    global USE_GITIGNORE, GENERATE_ASCII_TREE, STDOUT_MODE, ENABLE_TOGGLED_CONFIG_IN_WORKSPACE

    args = parse_arguments()

    if args.show_help:
        show_help()
        return

    STDOUT_MODE = args.stdout or args.dest == "-"
    INCLUDE_TIMESTAMP_IN_FILENAME = not args.no_timestamp
    ENABLE_TOGGLED_CONFIG_IN_WORKSPACE = bool(args.enable_toggled_config_in_workspace)
    GITIGNORE_RAW_PATTERNS = []
    PROCESSED_MANIFEST = []
    EXCLUDED_MANIFEST = []

    ANONYMIZE_RULES = compile_anonymize_rules(args.anonymize_rules)
    ANONYMIZE_MAP = {}
    ANONYMIZE_REVERSE_CACHE = {}
    ANONYMIZE_COUNTER = 0
    ANONYMIZED_FILES_COUNT = 0

    COMPRESS_CONTENT = bool(args.compress)
    COMPRESSED_PARTS_COUNT = 0
    COMPRESSION_SAVED_BYTES = 0

    SPLIT_FILE_MAX_LINES = max(0, int(args.split_file_max_lines or 0))
    SPLIT_FILE_MAX_BYTES = int((args.split_file_max_kb or 0.0) * 1024)
    SPLIT_FILE_PATTERN = None
    if args.split_file_pattern and args.split_file_pattern.strip():
        try:
            SPLIT_FILE_PATTERN = re.compile(args.split_file_pattern.strip())
        except re.error as e:
            log(f"Invalid --split-file-pattern regex: {e}", emoji="❗", force_console=True)
            sys.exit(2)
    SPLIT_FILES_REPORT = []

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

    filters = {
        'inc_paths': compile_regexes("INCLUDE_PATHS", args.inc_paths),
        'exc_paths': compile_regexes("EXCLUDE_PATHS", args.exc_paths),
        'inc_ext': compile_regexes("INCLUDE_FILE_EXTENSIONS", args.inc_ext),
        'exc_ext': compile_regexes("EXCLUDE_FILE_EXTENSIONS", args.exc_ext),
    }

    if args.mode == "filter-check":
        try:
            execute_filter_check(args.paths_to_check, filters)
        except Exception as e:
            print(f"Treatment error during filter check: {e}", file=sys.stderr)
            sys.exit(2)
        return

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
            LOG_FILE_PATH = os.path.join(DEST_DIR, f"{_file_prefix()}.log")
            LOG_FILE_HANDLE = open(LOG_FILE_PATH, 'w', encoding='utf-8')
            GENERATED_FILES["logs"].append(LOG_FILE_PATH)

    if args.mode == "paths-export":
        print_configuration(args.inc_paths, args.exc_paths, args.inc_ext, args.exc_ext, mode=args.mode)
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