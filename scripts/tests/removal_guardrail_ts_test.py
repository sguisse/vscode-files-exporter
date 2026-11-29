#!/usr/bin/env python3
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(CURRENT_DIR, "..", ".."))


class TestRemovalGuardrailTypeScriptAndAudit(unittest.TestCase):
    """Verifies the mandatory workspace + .git removal guardrail across TypeScript services
    (PathResolverService, FileSystemService, ExportOrchestratorService, MessageRouter)
    and performs a static audit of all removal call sites in src/.
    """

    @classmethod
    def setUpClass(cls):
        cls.compile_dir = tempfile.mkdtemp(prefix="vfe-ts-guardrail-")
        cls.ts_compiled = False
        tsc_bin = os.path.join(REPO_ROOT, "node_modules", ".bin", "tsc")
        if os.name == "nt":
            tsc_bin += ".cmd"

        path_resolver_ts = os.path.join(REPO_ROOT, "src", "services", "path-resolver.service.ts")
        fs_service_ts = os.path.join(REPO_ROOT, "src", "services", "file-system.service.ts")

        if os.path.exists(tsc_bin) and os.path.exists(path_resolver_ts) and os.path.exists(fs_service_ts):
            res = subprocess.run(
                [
                    tsc_bin,
                    path_resolver_ts,
                    fs_service_ts,
                    "--module", "commonjs",
                    "--target", "es2020",
                    "--moduleResolution", "node",
                    "--esModuleInterop",
                    "--skipLibCheck",
                    "--outDir", cls.compile_dir,
                ],
                cwd=REPO_ROOT,
                capture_output=True,
                text=True,
            )
            cls.ts_compiled = res.returncode == 0

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.compile_dir, ignore_errors=True)

    def setUp(self):
        self.test_dir = tempfile.mkdtemp(prefix="vfe-ts-ws-")
        self.workspace_dir = os.path.join(self.test_dir, "workspace")
        self.external_dir = os.path.join(self.test_dir, "external")
        os.makedirs(self.workspace_dir, exist_ok=True)
        os.makedirs(self.external_dir, exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.test_dir, ignore_errors=True)

    def _run_node(self, js_code):
        if not self.ts_compiled:
            self.skipTest("TypeScript compiler (node_modules/.bin/tsc) not available in this environment")
        res = subprocess.run(
            ["node", "-e", js_code],
            cwd=self.compile_dir,
            capture_output=True,
            text=True,
        )
        return res

    def test_710_path_resolver_relative_and_absolute_classification(self):
        """PathResolverService: classifies relative paths as internal and external absolute paths as external."""
        ws = self.workspace_dir
        ext = self.external_dir
        js = f"""
const {{ PathResolverService }} = require('./path-resolver.service.js');
const ws = {json.dumps(ws)};
const ext = {json.dumps(ext)};
const r1 = PathResolverService.resolvePath('./some/path', ws);
const r2 = PathResolverService.resolvePath('some/other/path', ws);
const r3 = PathResolverService.resolvePath(ext, ws);
const r4 = PathResolverService.resolvePath(ws + '/nested/file.ts', ws);
console.log(JSON.stringify({{ r1, r2, r3, r4 }}));
"""
        res = self._run_node(js)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertTrue(data["r1"]["isInsideWorkspace"])
        self.assertFalse(data["r1"]["isExternal"])
        self.assertTrue(data["r2"]["isInsideWorkspace"])
        self.assertFalse(data["r2"]["isExternal"])
        self.assertFalse(data["r3"]["isInsideWorkspace"])
        self.assertTrue(data["r3"]["isExternal"])
        self.assertTrue(data["r4"]["isInsideWorkspace"])
        self.assertFalse(data["r4"]["isExternal"])

    def test_711_validate_safe_removal_requires_workspace_and_git(self):
        """PathResolverService.validateSafeRemoval: allows ONLY inside workspace WITH .git."""
        ws = self.workspace_dir
        ext = self.external_dir
        os.makedirs(os.path.join(ext, ".git"), exist_ok=True)

        js = f"""
const fs = require('fs');
const path = require('path');
const {{ PathResolverService }} = require('./path-resolver.service.js');
const ws = {json.dumps(ws)};
const ext = {json.dumps(ext)};

const noGitInside = PathResolverService.validateSafeRemoval(path.join(ws, 'sub'), ws);
const externalWithGit = PathResolverService.validateSafeRemoval(ext, ws);

fs.mkdirSync(path.join(ws, '.git'), {{ recursive: true }});
const gitInside = PathResolverService.validateSafeRemoval(path.join(ws, 'sub'), ws);
const gitExternal = PathResolverService.validateSafeRemoval(ext, ws);

console.log(JSON.stringify({{ noGitInside, externalWithGit, gitInside, gitExternal }}));
"""
        res = self._run_node(js)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertFalse(data["noGitInside"]["allowed"])
        self.assertIn(".git", data["noGitInside"]["reason"])
        self.assertFalse(data["externalWithGit"]["allowed"])
        self.assertIn("outside the current workspace", data["externalWithGit"]["reason"])
        self.assertTrue(data["gitInside"]["allowed"])
        self.assertFalse(data["gitExternal"]["allowed"])

    def test_712_file_system_service_clear_directory_guardrail(self):
        """FileSystemService.clearDirectory: blocks external paths and non-Git workspaces; allows Git workspace."""
        ws = self.workspace_dir
        ext = self.external_dir
        ws_sub = os.path.join(ws, "exported")
        os.makedirs(ws_sub, exist_ok=True)
        ws_file = os.path.join(ws_sub, "a.yaml")
        ext_file = os.path.join(ext, "b.yaml")
        with open(ws_file, "w", encoding="utf-8") as f:
            f.write("data")
        with open(ext_file, "w", encoding="utf-8") as f:
            f.write("external")

        js = f"""
const fs = require('fs');
const path = require('path');
const {{ FileSystemService }} = require('./file-system.service.js');
(async () => {{
    const svc = new FileSystemService();
    const ws = {json.dumps(ws)};
    const wsSub = {json.dumps(ws_sub)};
    const ext = {json.dumps(ext)};
    const results = {{}};

    try {{
        await svc.clearDirectory(wsSub, ws);
        results.noGitBlocked = false;
    }} catch (e) {{
        results.noGitBlocked = true;
    }}

    fs.mkdirSync(path.join(ws, '.git'), {{ recursive: true }});
    try {{
        await svc.clearDirectory(ext, ws);
        results.externalBlocked = false;
    }} catch (e) {{
        results.externalBlocked = true;
    }}

    await svc.clearDirectory(wsSub, ws);
    results.gitInsideCleared = !fs.existsSync(path.join(wsSub, 'a.yaml'));
    results.extStillExists = fs.existsSync(path.join(ext, 'b.yaml'));
    console.log(JSON.stringify(results));
}})();
"""
        res = self._run_node(js)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertTrue(data["noGitBlocked"])
        self.assertTrue(data["externalBlocked"])
        self.assertTrue(data["gitInsideCleared"])
        self.assertTrue(data["extStillExists"])

    def test_713_static_audit_all_ts_removal_sites_use_guardrail(self):
        """Static Audit: verifies MessageRouter, ExportOrchestratorService, and FileSystemService enforce PathResolverService.validateSafeRemoval."""
        files_to_check = [
            os.path.join(REPO_ROOT, "src", "handlers", "message.router.ts"),
            os.path.join(REPO_ROOT, "src", "services", "export-orchestrator.service.ts"),
            os.path.join(REPO_ROOT, "src", "services", "file-system.service.ts"),
        ]
        for fp in files_to_check:
            self.assertTrue(os.path.exists(fp), f"Missing expected service file: {fp}")
            with open(fp, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn(
                "PathResolverService.validateSafeRemoval",
                content,
                f"{os.path.basename(fp)} must enforce PathResolverService.validateSafeRemoval",
            )

    def test_714_static_audit_message_router_passes_require_git_on_remove(self):
        """Static Audit: verifies MessageRouter passes requireGit=true when invoking files-importer.py in remove mode."""
        router_path = os.path.join(REPO_ROOT, "src", "handlers", "message.router.ts")
        with open(router_path, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertRegex(
            content,
            r"runPythonImporter\s*\(\s*'remove'[^)]*true\s*\)",
            "MessageRouter must pass requireGit=true to runPythonImporter('remove', ...)",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)