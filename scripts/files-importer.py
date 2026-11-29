#!/usr/bin/env python3
import argparse
import datetime
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from collections import defaultdict

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="replace")

# ─── Standalone Deployment Constants ──────────────────────────────────────────
# Current folder where this import script is executed (all bundled archive paths are relative to this folder)
SCRIPT_EXECUTION_DIR = os.path.dirname(os.path.abspath(__file__))
# Default target directory where exported files will be unarchived (populated on standalone download/copy)
DEFAULT_TARGET_DIR = ""


# ─── Archive Parsers (JSON, XML, YAML/YML, TOML) ──────────────────────────────

def _unquote_yaml(val):
    t = val.strip()
    if len(t) >= 2 and t[0] == '"' and t[-1] == '"':
        try:
            return json.loads(t)
        except Exception:
            return t[1:-1]
    if len(t) >= 2 and t[0] == "'" and t[-1] == "'":
        return t[1:-1]
    return t


def _parse_json_archive(raw):
    parsed = json.loads(raw)
    files = parsed.get("files", []) if isinstance(parsed, dict) else []
    entries = []
    for f in files:
        if not isinstance(f, dict):
            continue
        entries.append({
            "filename": str(f.get("filename") or ""),
            "extension": str(f.get("extension") or ""),
            "folder": str(f.get("path") or ""),
            "content": str(f.get("content") if f.get("content") is not None else ""),
            "part_index": int(f.get("part_index") or 1),
            "total_parts": int(f.get("total_parts") or 1),
            "anonymized": bool(f.get("anonymized", False)),
        })
    return entries


def _parse_xml_archive(raw):
    entries = []
    for block in re.findall(r"<file>([\s\S]*?)</file>", raw):
        fname_m = re.search(r"<filename>([\s\S]*?)</filename>", block)
        ext_m = re.search(r"<extension>([\s\S]*?)</extension>", block)
        path_m = re.search(r"<path>([\s\S]*?)</path>", block)
        pidx_m = re.search(r"<part_index>(\d+)</part_index>", block)
        ptot_m = re.search(r"<total_parts>(\d+)</total_parts>", block)
        anon_m = re.search(r"<anonymized>(true|false)</anonymized>", block, re.IGNORECASE)
        cdata_m = re.search(r"<content><!\[CDATA\[([\s\S]*?)\]\]></content>", block)

        content = cdata_m.group(1).replace("]]]]><![CDATA[>", "]]>") if cdata_m else ""
        entries.append({
            "filename": fname_m.group(1).strip() if fname_m else "",
            "extension": ext_m.group(1).strip() if ext_m else "",
            "folder": path_m.group(1).strip() if path_m else "",
            "content": content,
            "part_index": int(pidx_m.group(1)) if pidx_m else 1,
            "total_parts": int(ptot_m.group(1)) if ptot_m else 1,
            "anonymized": (anon_m.group(1).lower() == "true") if anon_m else False,
        })
    return entries


def _parse_yaml_archive(raw):
    entries = []
    lines = raw.splitlines()
    current = None
    in_content = False

    def flush():
        nonlocal current
        if current is not None:
            content_lines = current["content_lines"]
            while content_lines and content_lines[-1] == "":
                content_lines.pop()
            entries.append({
                "filename": current["filename"],
                "extension": current["extension"],
                "folder": current["folder"],
                "content": "\n".join(content_lines),
                "part_index": current["part_index"],
                "total_parts": current["total_parts"],
                "anonymized": current["anonymized"],
            })
            current = None

    for line in lines:
        if line.startswith("  - filename:"):
            flush()
            in_content = False
            current = {
                "filename": _unquote_yaml(line[len("  - filename:"):]),
                "extension": "",
                "folder": "",
                "part_index": 1,
                "total_parts": 1,
                "anonymized": False,
                "content_lines": [],
            }
        elif current is not None and not in_content:
            if line.startswith("    extension:"):
                current["extension"] = _unquote_yaml(line[len("    extension:"):])
            elif line.startswith("    path:"):
                current["folder"] = _unquote_yaml(line[len("    path:"):])
            elif line.startswith("    part_index:"):
                try:
                    current["part_index"] = int(line[len("    part_index:"):].strip())
                except ValueError:
                    current["part_index"] = 1
            elif line.startswith("    total_parts:"):
                try:
                    current["total_parts"] = int(line[len("    total_parts:"):].strip())
                except ValueError:
                    current["total_parts"] = 1
            elif line.startswith("    anonymized:"):
                current["anonymized"] = line[len("    anonymized:"):].strip().lower() == "true"
            elif line.startswith("    content:"):
                in_content = True
        elif current is not None and in_content:
            if line.startswith("      "):
                current["content_lines"].append(line[6:])
            elif line == "":
                current["content_lines"].append("")

    flush()
    return entries


def _parse_toml_archive(raw):
    entries = []
    blocks = re.split(r"(?m)^\[\[files\]\]\s*$", raw)
    for block in blocks[1:]:
        entry = {
            "filename": "",
            "extension": "",
            "folder": "",
            "content": "",
            "part_index": 1,
            "total_parts": 1,
            "anonymized": False,
        }
        for line in block.splitlines():
            stripped = line.strip()
            if not stripped or "=" not in stripped:
                continue
            key, val = stripped.split("=", 1)
            key = key.strip()
            val = val.strip()
            if key == "filename":
                entry["filename"] = _unquote_yaml(val)
            elif key == "extension":
                entry["extension"] = _unquote_yaml(val)
            elif key == "path":
                entry["folder"] = _unquote_yaml(val)
            elif key == "content":
                entry["content"] = _unquote_yaml(val)
            elif key == "part_index":
                try:
                    entry["part_index"] = int(val)
                except ValueError:
                    entry["part_index"] = 1
            elif key == "total_parts":
                try:
                    entry["total_parts"] = int(val)
                except ValueError:
                    entry["total_parts"] = 1
            elif key == "anonymized":
                entry["anonymized"] = val.lower() == "true"
        if entry["filename"]:
            entries.append(entry)
    return entries


def parse_exported_archive(file_path):
    """Parses a single exported archive file (.json, .xml, .yaml, .yml, .toml)."""
    ext = os.path.splitext(file_path)[1].lower()
    with open(file_path, "r", encoding="utf-8", errors="replace") as f:
        raw = f.read()

    if ext == ".json":
        return _parse_json_archive(raw)
    if ext == ".xml":
        return _parse_xml_archive(raw)
    if ext in (".yaml", ".yml"):
        return _parse_yaml_archive(raw)
    if ext == ".toml":
        return _parse_toml_archive(raw)
    return []


# ─── Source Resolution (Report / Folder / ZIP) ────────────────────────────────

def resolve_report_from_source(source_path):
    """Resolves a *-report.json path from a direct report file, folder, or .zip archive.
    Returns (report_path, temp_dir_to_cleanup_or_None).
    """
    if not source_path or not os.path.exists(source_path):
        raise FileNotFoundError(f"Import source not found: {source_path}")

    if os.path.isfile(source_path) and source_path.lower().endswith(".zip"):
        tmp_dir = tempfile.mkdtemp(prefix="fe-import-")
        try:
            with zipfile.ZipFile(source_path, "r") as zf:
                zf.extractall(tmp_dir)
            found = _find_report_in_dir(tmp_dir)
            if not found:
                shutil.rmtree(tmp_dir, ignore_errors=True)
                raise FileNotFoundError(f"No *-report.json found inside ZIP archive: {source_path}")
            return found, tmp_dir
        except Exception:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            raise

    if os.path.isdir(source_path):
        found = _find_report_in_dir(source_path)
        if not found:
            raise FileNotFoundError(f"No *-report.json found inside folder: {source_path}")
        return found, None

    return source_path, None


def _find_report_in_dir(root_dir):
    candidates = []
    for root, _, files in os.walk(root_dir):
        for fname in files:
            if fname.endswith("-report.json"):
                full = os.path.join(root, fname)
                candidates.append((os.path.getmtime(full), full))
    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0], reverse=True)
    return candidates[0][1]


# ─── Path Resolution & Removal Safety Guardrail ───────────────────────────────

def _is_path_within(candidate_path, root_path):
    """Returns True if candidate_path is equal to or strictly inside root_path (resolving symlinks)."""
    real_candidate = os.path.realpath(candidate_path)
    real_root = os.path.realpath(root_path)
    try:
        return os.path.commonpath([real_root, real_candidate]) == real_root
    except ValueError:
        return False


def validate_safe_removal(target_dir, workspace_root="", require_git=False):
    """Validates that removal occurs strictly inside the current workspace and (when required)
    that a .git directory/file exists at the workspace root.
    """
    resolved_target = os.path.abspath(target_dir)
    boundary_root = os.path.abspath(workspace_root) if workspace_root else resolved_target

    if workspace_root and not _is_path_within(resolved_target, boundary_root):
        raise PermissionError(
            f'Removal blocked: "{resolved_target}" is outside the current workspace ("{boundary_root}"). '
            "Deleting files in external paths is strictly forbidden."
        )

    if require_git:
        git_marker = os.path.join(boundary_root, ".git")
        if not os.path.exists(git_marker):
            raise PermissionError(
                f'Removal blocked: no ".git" directory found in target workspace "{boundary_root}". '
                "Removal is only allowed in Git-versioned workspaces."
            )

    return resolved_target, boundary_root


def _create_pre_removal_backup(files_to_remove, target_root, report_path):
    """Creates a lightweight ZIP recovery snapshot of files about to be removed."""
    if not files_to_remove:
        return ""
    report_dir = os.path.dirname(os.path.abspath(report_path))
    backups_dir = os.path.join(report_dir, ".recovery-snapshots")
    os.makedirs(backups_dir, exist_ok=True)
    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_zip = os.path.join(backups_dir, f"pre-remove-{ts}.zip")
    with zipfile.ZipFile(backup_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in files_to_remove:
            if os.path.isfile(file_path):
                arcname = os.path.relpath(file_path, target_root)
                zf.write(file_path, arcname=arcname)
    return backup_zip


def resolve_entry_relative_dir(entry_folder, workspace_folder_name, normalized_sources):
    """Resolves an archived folder path relative to the target workspace root."""
    if not entry_folder:
        return ""

    if workspace_folder_name:
        segments = [s for s in entry_folder.replace("\\", "/").split("/") if s]
        match_idx = -1
        for i in range(len(segments) - 1, -1, -1):
            if segments[i] == workspace_folder_name:
                match_idx = i
                break
        if match_idx != -1:
            rel_segments = segments[match_idx + 1:]
            return os.path.join(*rel_segments) if rel_segments else ""

    resolved_folder = os.path.abspath(entry_folder)
    for src in normalized_sources:
        if resolved_folder == src or resolved_folder.startswith(src + os.sep):
            rel = os.path.relpath(resolved_folder, src)
            return "" if rel == "." else rel

    return os.path.basename(resolved_folder)


def load_anonymization_map(report_data, report_path):
    """Loads reversible anonymization token mappings if present."""
    map_path = (
        report_data.get("results", {}).get("anonymization_map_path")
        or report_data.get("configuration", {}).get("anonymization", {}).get("map_file")
    )
    if not map_path:
        candidate = re.sub(r"-report\.json$", "-anonymization-map.json", report_path)
        if os.path.exists(candidate):
            map_path = candidate

    if map_path and not os.path.exists(map_path):
        fallback_map = os.path.join(os.path.dirname(os.path.abspath(report_path)), os.path.basename(map_path))
        if os.path.exists(fallback_map):
            map_path = fallback_map

    if map_path and os.path.exists(map_path):
        try:
            with open(map_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            mappings = data.get("mappings", {})
            if isinstance(mappings, dict):
                return mappings
        except Exception:
            return {}
    return {}


def reverse_anonymize_content(content, mappings):
    """Restores original values from anonymization tokens."""
    if not mappings:
        return content
    for token, original in mappings.items():
        if token in content:
            content = content.replace(token, original)
    return content


def load_report_and_reassemble(report_path, target_dir, reverse_anonymize=False):
    """Reads report.json, parses all archive chunks, and groups/orders split parts by target path."""
    if not report_path or not os.path.exists(report_path):
        raise FileNotFoundError(f"Report file not found: {report_path}")

    with open(report_path, "r", encoding="utf-8") as f:
        report = json.load(f)

    config = report.get("configuration") or {}
    results = report.get("results") or {}
    export_files = (results.get("generated_files") or {}).get("exports") or []
    source_dirs = config.get("source_dirs") or []
    workspace_folder_name = str(config.get("workspace_folder_name") or "").strip()
    normalized_sources = [os.path.abspath(s) for s in source_dirs if s]
    target_root = os.path.abspath(target_dir)

    mappings = load_anonymization_map(report, report_path) if reverse_anonymize else {}
    grouped = defaultdict(list)
    report_dir = os.path.dirname(os.path.abspath(report_path))

    for archive_ref in export_files:
        archive_path = archive_ref if os.path.isabs(archive_ref) else os.path.join(report_dir, archive_ref)
        if not os.path.exists(archive_path):
            fallback = os.path.join(report_dir, os.path.basename(archive_ref))
            script_fallback = os.path.join(SCRIPT_EXECUTION_DIR, os.path.basename(archive_ref))
            if os.path.exists(fallback):
                archive_path = fallback
            elif os.path.exists(script_fallback):
                archive_path = script_fallback
            else:
                continue

        entries = parse_exported_archive(archive_path)
        for entry in entries:
            fname = entry["filename"]
            ext = entry["extension"]
            full_name = f"{fname}.{ext}" if ext else fname
            if not full_name:
                continue

            rel_dir = resolve_entry_relative_dir(entry["folder"], workspace_folder_name, normalized_sources)
            out_path = os.path.normpath(os.path.join(target_root, rel_dir, full_name))
            if out_path != target_root and not out_path.startswith(target_root + os.sep):
                continue

            content = entry["content"]
            if reverse_anonymize and entry.get("anonymized") and mappings:
                content = reverse_anonymize_content(content, mappings)

            grouped[out_path].append({
                "part_index": entry["part_index"],
                "total_parts": entry["total_parts"],
                "content": content,
            })

    reassembled = {}
    split_summary = []
    for out_path, parts in grouped.items():
        parts.sort(key=lambda p: p["part_index"])
        if len(parts) > 1:
            joined = "".join(p["content"] for p in parts)
            split_summary.append({"path": out_path, "parts_reassembled": len(parts)})
        else:
            joined = parts[0]["content"]
        reassembled[out_path] = joined

    return report, reassembled, split_summary


# ─── Execution Modes ──────────────────────────────────────────────────────────

def execute_extract(report_path, target_dir, reverse_anonymize=False):
    _, reassembled, split_summary = load_report_and_reassemble(
        report_path, target_dir, reverse_anonymize=reverse_anonymize
    )
    extracted_files = []
    for out_path, content in sorted(reassembled.items()):
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(content)
        extracted_files.append(out_path)

    return {
        "status": "ok",
        "target_dir": os.path.abspath(target_dir),
        "extracted_count": len(extracted_files),
        "split_files_reassembled": split_summary,
        "files": extracted_files,
    }


def execute_list_targets(report_path, target_dir):
    _, reassembled, _ = load_report_and_reassemble(report_path, target_dir, reverse_anonymize=False)
    files = sorted(reassembled.keys())
    return {
        "status": "ok",
        "target_dir": os.path.abspath(target_dir),
        "total_files": len(files),
        "files": files,
    }


def execute_status(report_path, target_dir):
    report, reassembled, _ = load_report_and_reassemble(report_path, target_dir, reverse_anonymize=False)
    files = sorted(reassembled.keys())
    total = len(files)
    existing = sum(1 for p in files if os.path.exists(p))
    pct = round((existing / total) * 100) if total > 0 else 0
    toggle_enabled = bool((report.get("configuration") or {}).get("enable_toggled_config_in_workspace", False))
    return {
        "status": "ok",
        "target_dir": os.path.abspath(target_dir),
        "total_files": total,
        "existing_files": existing,
        "correspondence_percent": pct,
        "is_active": total > 0 and pct >= 80,
        "enable_toggled_config_in_workspace": toggle_enabled,
    }


def execute_remove(
    report_path,
    target_dir,
    require_git=False,
    workspace_root="",
    require_toggle_flag=False,
    backup_before_remove=False,
):
    target_root, boundary_root = validate_safe_removal(
        target_dir, workspace_root=workspace_root, require_git=require_git
    )

    report, reassembled, _ = load_report_and_reassemble(report_path, target_root, reverse_anonymize=False)
    toggle_enabled = bool((report.get("configuration") or {}).get("enable_toggled_config_in_workspace", False))
    if require_toggle_flag and not toggle_enabled:
        raise PermissionError(
            'Removal blocked: report configuration does not have "enable_toggled_config_in_workspace" enabled.'
        )

    candidates_to_remove = []
    for out_path in sorted(reassembled.keys()):
        resolved = os.path.abspath(out_path)
        if not resolved.startswith(target_root + os.sep):
            continue
        if not _is_path_within(resolved, boundary_root):
            continue
        if os.path.islink(resolved):
            # Refuse to follow or remove symlinks pointing outside the workspace boundary
            if not _is_path_within(os.path.realpath(resolved), boundary_root):
                continue
        if os.path.exists(resolved):
            candidates_to_remove.append(resolved)

    recovery_snapshot = ""
    if backup_before_remove and candidates_to_remove:
        recovery_snapshot = _create_pre_removal_backup(candidates_to_remove, target_root, report_path)

    removed_files = []
    touched_dirs = set()
    for resolved in candidates_to_remove:
        if os.path.exists(resolved):
            os.remove(resolved)
            removed_files.append(resolved)
            touched_dirs.add(os.path.dirname(resolved))

    removed_dirs = 0
    for d in sorted(touched_dirs, key=len, reverse=True):
        curr = d
        while curr.startswith(target_root + os.sep) and curr != target_root:
            if not _is_path_within(curr, boundary_root):
                break
            try:
                if not os.listdir(curr):
                    os.rmdir(curr)
                    removed_dirs += 1
                    curr = os.path.dirname(curr)
                else:
                    break
            except OSError:
                break

    has_git = os.path.exists(os.path.join(boundary_root, ".git"))
    git_restore_hint = "git checkout -- ." if has_git else ""

    return {
        "status": "ok",
        "target_dir": target_root,
        "removed_count": len(removed_files),
        "removed_dirs": removed_dirs,
        "files": removed_files,
        "recovery_snapshot": recovery_snapshot,
        "git_restore_hint": git_restore_hint,
    }


def parse_arguments():
    parser = argparse.ArgumentParser(description="CLI tool for importing and extracting Files Exporter archives.")
    parser.add_argument(
        "--mode",
        choices=["extract", "list-targets", "status", "remove"],
        default="extract",
        help="Operation mode.",
    )
    parser.add_argument("--report", default="", help="Path to the *-report.json file.")
    parser.add_argument("--source", default="", help="Path to a *-report.json file, export folder, or .zip archive.")
    parser.add_argument(
        "--target-dir",
        default=DEFAULT_TARGET_DIR,
        help="Target workspace or destination directory (defaults to DEFAULT_TARGET_DIR when bundled).",
    )
    parser.add_argument(
        "--workspace-root",
        default="",
        help="Current workspace root boundary. When supplied with --mode remove, removal outside this root is blocked.",
    )
    parser.add_argument(
        "--reverse-anonymize",
        action="store_true",
        default=False,
        help="Restore anonymized values using the companion -anonymization-map.json file.",
    )
    parser.add_argument(
        "--require-git",
        action="store_true",
        default=False,
        help="Require a .git directory in the workspace before allowing file removal.",
    )
    parser.add_argument(
        "--require-toggle-flag",
        action="store_true",
        default=False,
        help="Require enable_toggled_config_in_workspace=true in the report before allowing removal.",
    )
    parser.add_argument(
        "--backup-before-remove",
        action="store_true",
        default=False,
        help="Create a pre-removal recovery ZIP snapshot next to the report before deleting files.",
    )
    return parser.parse_args()


def main():
    args = parse_arguments()
    tmp_dir = None
    try:
        target_dir = args.target_dir or DEFAULT_TARGET_DIR
        if not target_dir:
            print(json.dumps({"status": "error", "error": "the following arguments are required: --target-dir"}), file=sys.stderr)
            sys.exit(2)

        if args.report:
            report_path = args.report
            if not os.path.isabs(report_path) and not os.path.exists(report_path):
                rel_candidate = os.path.join(SCRIPT_EXECUTION_DIR, report_path)
                if os.path.exists(rel_candidate):
                    report_path = rel_candidate
        elif args.source:
            report_path, tmp_dir = resolve_report_from_source(args.source)
        else:
            raise FileNotFoundError("Either --report or --source must be provided.")

        if args.mode == "extract":
            result = execute_extract(report_path, target_dir, reverse_anonymize=args.reverse_anonymize)
        elif args.mode == "list-targets":
            result = execute_list_targets(report_path, target_dir)
        elif args.mode == "status":
            result = execute_status(report_path, target_dir)
        elif args.mode == "remove":
            result = execute_remove(
                report_path,
                target_dir,
                require_git=args.require_git,
                workspace_root=args.workspace_root,
                require_toggle_flag=args.require_toggle_flag,
                backup_before_remove=args.backup_before_remove,
            )
        else:
            print(json.dumps({"status": "error", "error": f"Unknown mode: {args.mode}"}), file=sys.stderr)
            sys.exit(2)

        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)
    except FileNotFoundError as e:
        print(json.dumps({"status": "error", "error": str(e)}), file=sys.stderr)
        sys.exit(2)
    except PermissionError as e:
        print(json.dumps({"status": "error", "error": str(e)}), file=sys.stderr)
        sys.exit(3)
    except Exception as e:
        print(json.dumps({"status": "error", "error": str(e)}), file=sys.stderr)
        sys.exit(1)
    finally:
        if tmp_dir and os.path.exists(tmp_dir):
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()