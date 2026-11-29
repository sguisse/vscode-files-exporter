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

    def _create_sample_report(self, files_spec, workspace_name="current_workspace", enable_toggle=False):
        archive_path = os.path.join(self.archive_dir, "export_01.json")
        with open(archive_path, "w", encoding="utf-8") as f:
            json.dump({"files": files_spec}, f)
        report_path = os.path.join(self.archive_dir, "export-2026-11-29_10-00-00-report.json")
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "timestamp": "2026-11-29_10-00-00",
                    "configuration": {
                        "source_dirs": [f"/orig/{workspace_name}"],
                        "workspace_folder_name": workspace_name,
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

    def test_703_remove_blocked_in_external_absolute_path_even_with_git(self):
        """Guardrail BLOCK: Removal in an external absolute path is blocked EVEN IF both dirs have .git."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        os.makedirs(os.path.join(self.external_dir, ".git"), exist_ok=True)
        report = self._create_sample_report([
            {"filename": "secret", "extension": "txt", "path": "/orig/current_workspace", "content": "do not delete\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.external_dir)
        ext_file = os.path.join(self.external_dir, "secret.txt")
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

    def test_704_remove_blocked_via_relative_parent_traversal_target(self):
        """Guardrail BLOCK: Relative path traversal (../external_location) as --target-dir is blocked."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        report = self._create_sample_report([
            {"filename": "escape", "extension": "txt", "path": "/orig/current_workspace", "content": "stay\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.external_dir)
        ext_file = os.path.join(self.external_dir, "escape.txt")
        traversal_target = os.path.join(self.workspace_dir, "..", "external_location")

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", traversal_target,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 3)
        self.assertTrue(os.path.exists(ext_file))

    def test_705_remove_blocked_for_symlink_escaping_workspace(self):
        """Guardrail BLOCK: Symlink inside workspace pointing to external file is NOT removed."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        external_secret = os.path.join(self.external_dir, "outside.txt")
        with open(external_secret, "w", encoding="utf-8") as f:
            f.write("external data\n")

        link_path = os.path.join(self.workspace_dir, "outside.txt")
        try:
            os.symlink(external_secret, link_path)
        except (OSError, NotImplementedError):
            self.skipTest("Symlinks not supported on this platform")

        report = self._create_sample_report([
            {"filename": "outside", "extension": "txt", "path": "/orig/current_workspace", "content": "x\n"},
        ])
        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", self.workspace_dir,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 0, rem_res.stderr)
        self.assertEqual(json.loads(rem_res.stdout)["removed_count"], 0)
        self.assertTrue(os.path.exists(external_secret))
        self.assertTrue(os.path.islink(link_path))

    def test_706_remove_allowed_in_workspace_subfolder_when_root_has_git(self):
        """Guardrail PASS: Removal in a nested subfolder of a Git-versioned workspace succeeds."""
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        sub_target = os.path.join(self.workspace_dir, "packages", "submod")
        os.makedirs(sub_target, exist_ok=True)

        report = self._create_sample_report([
            {"filename": "mod", "extension": "py", "path": "/orig/current_workspace", "content": "ok = True\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", sub_target)
        self.assertTrue(os.path.exists(os.path.join(sub_target, "mod.py")))

        rem_res = self._run_importer(
            "--mode", "remove",
            "--report", report,
            "--target-dir", sub_target,
            "--workspace-root", self.workspace_dir,
            "--require-git",
        )
        self.assertEqual(rem_res.returncode, 0, rem_res.stderr)
        self.assertEqual(json.loads(rem_res.stdout)["removed_count"], 1)
        self.assertFalse(os.path.exists(os.path.join(sub_target, "mod.py")))

    def test_707_standalone_shell_script_enforces_guardrail(self):
        """Guardrail (SH context): Standalone shell script invoking files-importer.py --mode remove respects .git & workspace boundary."""
        report = self._create_sample_report([
            {"filename": "sh_test", "extension": "txt", "path": "/orig/current_workspace", "content": "from sh\n"},
        ])
        self._run_importer("--mode", "extract", "--report", report, "--target-dir", self.workspace_dir)
        target_file = os.path.join(self.workspace_dir, "sh_test.txt")

        sh_path = os.path.join(self.test_dir, "run-remove.sh")
        with open(sh_path, "w", encoding="utf-8") as f:
            f.write(
                "#!/usr/bin/env bash\n"
                "set -euo pipefail\n"
                f'"{sys.executable}" "{IMPORTER_SCRIPT}" --mode remove --report "{report}" '
                f'--target-dir "{self.workspace_dir}" --workspace-root "{self.workspace_dir}" --require-git\n'
            )
        os.chmod(sh_path, os.stat(sh_path).st_mode | stat.S_IEXEC)

        # Without .git -> must fail with exit code 3 and keep file intact
        res_blocked = subprocess.run(["bash", sh_path], capture_output=True, text=True)
        self.assertEqual(res_blocked.returncode, 3)
        self.assertTrue(os.path.exists(target_file))

        # Add .git -> must succeed and remove file
        os.makedirs(os.path.join(self.workspace_dir, ".git"), exist_ok=True)
        res_ok = subprocess.run(["bash", sh_path], capture_output=True, text=True)
        self.assertEqual(res_ok.returncode, 0, res_ok.stderr)
        self.assertFalse(os.path.exists(target_file))

    def test_708_remove_blocked_without_toggle_flag_when_required(self):
        """Guardrail BLOCK: Removal with --require-toggle-flag is blocked when enable_toggled_config_in_workspace is false."""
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
        with zipfile.ZipFile(snapshot_path, "r") as zf:
            self.assertIn(os.path.join("src", "toggle_me.ts"), zf.namelist())


if __name__ == "__main__":
    unittest.main(verbosity=2)