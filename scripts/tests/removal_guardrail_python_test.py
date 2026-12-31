#!/usr/bin/env python3
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile

# ─── Dynamic Script Locator ───────────────────────────────────────────────────
current_dir = os.path.dirname(os.path.abspath(__file__))
IMPORTER_SCRIPT = None

curr = current_dir
while curr and curr != os.path.dirname(curr):
    cand = os.path.join(curr, "files-importer.py")
    if os.path.exists(cand):
        IMPORTER_SCRIPT = cand
        break
    curr = os.path.dirname(curr)

if not IMPORTER_SCRIPT:
    print("🚨 CRITICAL: Cannot locate 'files-importer.py' in the directory tree.", file=sys.stderr)
    sys.exit(1)


class TestRemovalGuardrailPythonAndShell(unittest.TestCase):
    """Enforces the mandatory removal guardrail across Python CLI and standalone shell execution:
    Removal can ONLY occur inside the current workspace AND when a '.git' directory/file is present.
    """

    def setUp(self):
        self.test_dir = tempfile.mkdtemp(prefix="vfe-guardrail-py-")
        self.archive_dir = os.path.join(self.test_dir, "archives")
        self.workspace_dir = os.path.join(self.test_dir, "current_workspace")
        self.external_dir = os.path.join(self.test_dir, "external_location")
        os.makedirs(self.archive_dir, exist_ok=True)
        os.makedirs(self.workspace_dir, exist_ok=True)
        os.makedirs(self.external_dir, exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.test_dir, ignore_errors=True)

    def _run_importer(self, *args):
        cmd = [sys.executable, IMPORTER_SCRIPT] + list(args)
        return subprocess.run(cmd, capture_output=True, text=True)

    def _init_git_repo(self, repo_dir):
        subprocess.run(["git", "init"], cwd=repo_dir, capture_output=True, check=True)
        subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=repo_dir, capture_output=True, check=True)
        subprocess.run(["git", "config", "user.name", "CI"], cwd=repo_dir, capture_output=True, check=True)

    def _create_sample_report(self, files_spec, workspace_name="current_workspace", enable_toggle=False, fmt="json"):
        archive_name = f"export_01.{fmt}"
        archive_path = os.path.join(self.archive_dir, archive_name)
        if fmt == "json":
            with open(archive_path, "w", encoding="utf-8") as f:
                json.dump({"files": files_spec}, f)
        else:
            with open(archive_path, "w", encoding="utf-8") as f:
                f.write("plain text export\n")
        report_path = os.path.join(self.archive_dir, "export-2026-11-29_10-00-00-report.json")
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "timestamp": "2026-11-29_10-00-00",
                    "configuration": {
                        "source_dirs": [f"/orig/{workspace_name}"],
                        "workspace_folder_name": workspace_name,
                        "format": fmt,
                        "enable_toggled_config_in_workspace": enable_toggle,
                    },
                    "results": {"generated_files": {"exports": [archive_path]}},
                },
                f,
                indent=2,
            )
        return report_path

    def test_700_remove_allowed_inside_workspace_with_git_dir(self):
        """Guardrail PASS: Removal inside current workspace WITH .git directory succeeds."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        report = self._create_sample_report([
            {"filename": "app", "extension": "ts", "path": "/orig/current_workspace/src", "content": "export const a = 1;\n"},
        ])

        ext_res = self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        self.assertEqual(ext_res.returncode, 0, ext_res.stderr)
        target_file = os.path.join(self.workspace_dir, "src", "app.ts")
        self.assertTrue(os.path.exists(target_file))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 0, rem_res.stderr)
        payload = json.loads(rem_res.stdout)
        self.assertEqual(payload["removed_count"], 1)
        self.assertFalse(os.path.exists(target_file))
        self.assertTrue(os.path.exists(os.path.join(self.workspace_dir, ".git")))

    def test_701_remove_allowed_inside_workspace_with_git_file_worktree(self):
        """Guardrail PASS: Removal inside current workspace WITH .git file (worktree/submodule) succeeds."""
        with open(os.path.join(self.workspace_dir, ".git"), "w", encoding="utf-8") as f:
            f.write("gitdir: /some/parent/.git/worktrees/wt1\n")
        report = self._create_sample_report([
            {"filename": "note", "extension": "md", "path": "/orig/current_workspace/docs", "content": "# hi\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 0, rem_res.stderr)
        self.assertEqual(json.loads(rem_res.stdout)["removed_count"], 1)
        self.assertTrue(os.path.isfile(os.path.join(self.workspace_dir, ".git")))

    def test_702_remove_blocked_inside_workspace_without_git(self):
        """Guardrail BLOCK: Removal inside current workspace WITHOUT .git directory is blocked (exit 3)."""
        report = self._create_sample_report([
            {"filename": "keep", "extension": "py", "path": "/orig/current_workspace/pkg", "content": "x = 1\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        target_file = os.path.join(self.workspace_dir, "pkg", "keep.py")
        self.assertTrue(os.path.exists(target_file))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 3)
        err = json.loads(rem_res.stderr)
        self.assertIn(".git", err["error"])
        self.assertTrue(os.path.exists(target_file))

    def test_703_remove_blocked_on_external_path_even_with_git(self):
        """Guardrail BLOCK: Removal targeting an external directory is blocked even when .git exists (exit 3)."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        os.makedirs(os.path.join(self.external_dir, ".git"), exist_ok=True)
        report = self._create_sample_report(
            [{"filename": "ext", "extension": "ts", "path": "/orig/external_location/src", "content": "export const e = 1;\n"}],
            workspace_name="external_location",
        )
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.external_dir)
        ext_file = os.path.join(self.external_dir, "src", "ext.ts")
        self.assertTrue(os.path.exists(ext_file))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.external_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 3)
        err = json.loads(rem_res.stderr)
        self.assertIn("outside the current workspace", err["error"])
        self.assertTrue(os.path.exists(ext_file))

    def test_708_remove_blocked_when_toggle_flag_disabled_and_required(self):
        """Guardrail BLOCK: Removal with --require-toggle-flag is blocked when flag is false."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        report = self._create_sample_report(
            [{"filename": "cfg", "extension": "yaml", "path": "/orig/current_workspace/config", "content": "a: 1\n"}],
            enable_toggle=False,
        )
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        target_file = os.path.join(self.workspace_dir, "config", "cfg.yaml")
        self.assertTrue(os.path.exists(target_file))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
            "--require-toggle-flag",
        )
        self.assertEqual(rem_res.returncode, 3)
        err = json.loads(rem_res.stderr)
        self.assertIn("enable_toggled_config_in_workspace", err["error"])
        self.assertTrue(os.path.exists(target_file))

    def test_709_remove_creates_pre_removal_recovery_snapshot_and_git_hint(self):
        """Guardrail PASS: Removal with --backup-before-remove creates a recovery ZIP snapshot and returns git_restore_hint."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        report = self._create_sample_report(
            [{"filename": "toggle_me", "extension": "ts", "path": "/orig/current_workspace/src", "content": "export const ok = true;\n"}],
            enable_toggle=True,
        )
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        target_file = os.path.join(self.workspace_dir, "src", "toggle_me.ts")
        self.assertTrue(os.path.exists(target_file))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
            "--require-toggle-flag",
            "--backup-before-remove",
        )
        self.assertEqual(rem_res.returncode, 0, rem_res.stderr)
        payload = json.loads(rem_res.stdout)
        self.assertEqual(payload["removed_count"], 1)
        self.assertFalse(os.path.exists(target_file))
        self.assertEqual(payload["git_restore_hint"], "git checkout -- .")
        snapshot_path = payload["recovery_snapshot"]
        self.assertTrue(snapshot_path and os.path.isfile(snapshot_path))
        self.assertEqual(os.path.dirname(snapshot_path), os.path.join(self.workspace_dir, ".file-exporter", "recovery-snapshots"))
        with zipfile.ZipFile(snapshot_path, "r") as zf:
            self.assertIn(os.path.join("src", "toggle_me.ts"), zf.namelist())

    def test_715_dirty_git_tree_blocks_remove_until_force_and_snapshots(self):
        """Guardrail BLOCK/PASS: --check-git-clean blocks remove on untracked/dirty files (exit 4); --force snapshots and removes."""
        self._init_git_repo(self.workspace_dir)
        report = self._create_sample_report(
            [{"filename": "dirty", "extension": "ts", "path": "/orig/current_workspace/src", "content": "export const d = 1;\n"}],
            enable_toggle=True,
        )
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        target_file = os.path.join(self.workspace_dir, "src", "dirty.ts")
        self.assertTrue(os.path.exists(target_file))

        # Untracked file should trigger exit code 4
        blocked = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
            "--require-toggle-flag",
            "--check-git-clean",
        )
        self.assertEqual(blocked.returncode, 4, blocked.stderr)
        err = json.loads(blocked.stderr)
        self.assertEqual(err["status"], "conflict")
        self.assertIn(os.path.abspath(target_file), err["dirty_files"])
        self.assertTrue(os.path.exists(target_file))

        # With --force, creates recovery snapshot and removes
        forced = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
            "--require-toggle-flag",
            "--check-git-clean",
            "--force",
        )
        self.assertEqual(forced.returncode, 0, forced.stderr)
        payload = json.loads(forced.stdout)
        self.assertEqual(payload["removed_count"], 1)
        self.assertTrue(payload["recovery_snapshot"] and os.path.isfile(payload["recovery_snapshot"]))

    def test_716_dirty_git_tree_blocks_extract_until_force_and_snapshots(self):
        """Guardrail BLOCK/PASS: --check-git-clean blocks extract overwrite on modified file (exit 4); --force snapshots first."""
        self._init_git_repo(self.workspace_dir)
        report = self._create_sample_report(
            [{"filename": "mod", "extension": "ts", "path": "/orig/current_workspace/src", "content": "export const v = 2;\n"}],
            enable_toggle=True,
        )
        target_file = os.path.join(self.workspace_dir, "src", "mod.ts")
        os.makedirs(os.path.dirname(target_file), exist_ok=True)
        with open(target_file, "w", encoding="utf-8") as f:
            f.write("export const v = 1;\n")
        subprocess.run(["git", "add", "."], cwd=self.workspace_dir, check=True)
        subprocess.run(["git", "commit", "-m", "init"], cwd=self.workspace_dir, capture_output=True, check=True)

        # Local uncommitted edit
        with open(target_file, "w", encoding="utf-8") as f:
            f.write("export const v = 999;\n")

        blocked = self._run_importer(
            "--mode", "extract",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--check-git-clean",
        )
        self.assertEqual(blocked.returncode, 4, blocked.stderr)

        forced = self._run_importer(
            "--mode", "extract",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--check-git-clean",
            "--force",
        )
        self.assertEqual(forced.returncode, 0, forced.stderr)
        payload = json.loads(forced.stdout)
        self.assertTrue(payload["recovery_snapshot"] and os.path.isfile(payload["recovery_snapshot"]))

    def test_717_non_structured_txt_format_blocked_for_toggle_removal(self):
        """Guardrail BLOCK: TXT/MD non-structured archives are rejected for toggle removal (exit 3)."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        report = self._create_sample_report([], enable_toggle=True, fmt="txt")
        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
            "--require-toggle-flag",
        )
        self.assertEqual(rem_res.returncode, 3)
        err = json.loads(rem_res.stderr)
        self.assertIn("not structured", err["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)