import os
import shutil
import subprocess
import tempfile
import unittest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


class TestAiChatReferencesTs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp_dir = tempfile.mkdtemp(prefix="vfe-ai-chat-refs-")
        tsc_bin = os.path.join(ROOT_DIR, "node_modules", ".bin", "tsc")
        util_ts = os.path.join(ROOT_DIR, "src", "services", "ai-chat", "ai-chat-references.util.ts")
        cmd = [
            tsc_bin,
            "--module", "commonjs",
            "--target", "ES2022",
            "--rootDir", os.path.join(ROOT_DIR, "src"),
            "--skipLibCheck",
            "--outDir", cls.tmp_dir,
            util_ts,
        ]
        proc = subprocess.run(cmd, cwd=ROOT_DIR, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"Failed to compile ai-chat-references.util.ts:\n{proc.stdout}\n{proc.stderr}")
        cls.util_js = os.path.join(cls.tmp_dir, "services", "ai-chat", "ai-chat-references.util.js")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp_dir, ignore_errors=True)

    def _run_node(self, script_body: str):
        proc = subprocess.run(["node", "-e", script_body], cwd=ROOT_DIR, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, msg=f"Node assertion failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")

    def test_sort_notebooks_normalized_alphabetical(self):
        self._run_node(f"""
const assert = require('assert');
const mod = require({self.util_js!r});
const unsorted = [
  {{ id: 'z', title: '🔥 vscode-file-exporter - codebase sync' }},
  {{ id: 'n10', title: '10 - Advanced Patterns' }},
  {{ id: 'n2', title: '02 - Architecture' }},
  {{ id: 'a', title: 'Économie & Budget' }},
  {{ id: 'b', title: '🔥 Bom-Manager - codebase sync' }}
];
const sorted = mod.sortNotebooksAlphabetically(unsorted);
assert.deepStrictEqual(sorted.map((x) => x.id), ['n2', 'n10', 'b', 'a', 'z']);
""")

    def test_sort_notebooks_by_creation_and_modification(self):
        self._run_node(f"""
const assert = require('assert');
const mod = require({self.util_js!r});
assert.strictEqual(mod.parseNotebookDateMs('Date de création : décembre 8, 2026'), Date.UTC(2026, 11, 8));
assert.strictEqual(mod.parseNotebookDateMs('Created Sep 12, 2026'), Date.UTC(2026, 8, 12));
const sample = [
  {{ id: 'vfe', title: '🔥 vscode-file-exporter - codebase sync', createdLabel: 'Date de création : décembre 8, 2026', recentOrder: 1 }},
  {{ id: 'bmad', title: '01 - SDLC + BMAD V6.12 Method', createdLabel: 'Date de création : septembre 12, 2026', recentOrder: 2 }},
  {{ id: 'pre', title: '🔥 Preseason Component Planning - codebase sync', createdLabel: 'Date de création : décembre 24, 2026', recentOrder: 4 }},
  {{ id: 'smart', title: '🔥 Smart Supply - codebase sync', createdLabel: 'Date de création : décembre 13, 2026', lastModifiedAt: '2026-12-28T14:00:00.000Z', recentOrder: 7 }}
];
assert.deepStrictEqual(mod.sortNotebooks(sample, 'created-desc').map((x) => x.id), ['pre', 'smart', 'vfe', 'bmad']);
assert.deepStrictEqual(mod.sortNotebooks(sample, 'created-asc').map((x) => x.id), ['bmad', 'vfe', 'smart', 'pre']);
assert.deepStrictEqual(mod.sortNotebooks(sample, 'modified-desc').map((x) => x.id), ['smart', 'vfe', 'bmad', 'pre']);
assert.deepStrictEqual(mod.sortNotebooks(sample, 'modified-asc').map((x) => x.id), ['smart', 'pre', 'bmad', 'vfe']);
""")

    def test_sort_extra_skills_by_creation_and_modification(self):
        self._run_node(f"""
const assert = require('assert');
const mod = require({self.util_js!r});
const skills = [
  {{ id: 'ux', name: '🎨 UX Reviewer', createdAt: '2026-12-10T10:00:00.000Z', modifiedAt: '2026-12-20T09:00:00.000Z' }},
  {{ id: 'arch', name: '01 - Architect', createdAt: '2026-11-05T08:00:00.000Z', modifiedAt: '2026-12-26T15:00:00.000Z' }},
  {{ id: 'sec', name: 'Security Auditor', createdAt: '2026-12-24T12:00:00.000Z', modifiedAt: '2026-12-24T12:00:00.000Z' }}
];
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'alpha-asc').map((x) => x.id), ['arch', 'sec', 'ux']);
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'alpha-desc').map((x) => x.id), ['ux', 'sec', 'arch']);
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'created-desc').map((x) => x.id), ['sec', 'ux', 'arch']);
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'created-asc').map((x) => x.id), ['arch', 'ux', 'sec']);
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'modified-desc').map((x) => x.id), ['arch', 'sec', 'ux']);
assert.deepStrictEqual(mod.sortExtraSkills(skills, 'modified-asc').map((x) => x.id), ['ux', 'sec', 'arch']);
""")

    def test_session_attachment_ledger_delta_and_fingerprint(self):
        self._run_node(f"""
const assert = require('assert');
const mod = require({self.util_js!r});
const f1 = {{ path: '/tmp/export.yaml', sizeBytes: 1000, mtimeMs: 100 }};
const f2 = {{ path: '/tmp/export.yaml', sizeBytes: 1050, mtimeMs: 200 }};
const f3 = {{ path: '/tmp/extra.ts', sizeBytes: 300, mtimeMs: 150 }};
const prev = {{
  notebooks: new Map([['nb-1', 1]]),
  files: new Map([['/tmp/export.yaml', {{ fingerprint: mod.buildExternalFileFingerprint(f1), turn: 1 }}]])
}};
const dUnchanged = mod.computeSessionAttachmentDelta({{
  isNewSession: false, attachPolicy: 'new-session-or-changed', previousLedger: prev,
  selectedNotebookIds: ['nb-1', 'nb-2'], candidateFiles: [f1, f3]
}});
assert.deepStrictEqual(dUnchanged.notebooksToAttach, ['nb-2']);
assert.deepStrictEqual(dUnchanged.filesToAttach, ['/tmp/extra.ts']);
const dReattached = mod.computeSessionAttachmentDelta({{
  isNewSession: false, attachPolicy: 'new-session-or-changed', previousLedger: prev,
  selectedNotebookIds: ['nb-1'], candidateFiles: [f1],
  reattachedFilePaths: ['/tmp/export.yaml', '/tmp/not-selected.ts']
}});
assert.deepStrictEqual(dReattached.filesToAttach, ['/tmp/export.yaml']);
const dRefreshed = mod.computeSessionAttachmentDelta({{
  isNewSession: false, attachPolicy: 'new-session-or-changed', previousLedger: prev,
  selectedNotebookIds: ['nb-1'], candidateFiles: [f2]
}});
assert.deepStrictEqual(dRefreshed.filesToAttach, ['/tmp/export.yaml']);
const dNew = mod.computeSessionAttachmentDelta({{
  isNewSession: true, attachPolicy: 'new-session-or-changed', previousLedger: prev,
  selectedNotebookIds: ['nb-1'], candidateFiles: [f1]
}});
assert.deepStrictEqual(dNew.notebooksToAttach, ['nb-1']);
assert.deepStrictEqual(dNew.filesToAttach, ['/tmp/export.yaml']);
""")

    def test_extra_skill_conflict_and_preflight_budget(self):
        self._run_node(f"""
const assert = require('assert');
const mod = require({self.util_js!r});
assert.strictEqual(mod.hasExtraSkillPatchConflict(true, {{ description: 'Review', instructions: 'Do not output a patch.' }}), true);
assert.strictEqual(mod.hasExtraSkillPatchConflict(false, {{ description: 'Review', instructions: 'Do not output a patch.' }}), false);
assert.strictEqual(mod.computePreFlightBudget({{ promptText: 'abc', extraSkillTexts: [], fileBytes: 10, missingCount: 0 }}).level, 'healthy');
assert.strictEqual(mod.computePreFlightBudget({{ promptText: 'abc', extraSkillTexts: [], fileBytes: 10, missingCount: 1 }}).level, 'error');
""")

    def test_models_yaml_helium_and_webview_no_window_prompt(self):
        models_path = os.path.join(ROOT_DIR, "assets", "ai-chat", "models.yaml")
        with open(models_path, "r", encoding="utf-8") as fh:
            models_raw = fh.read()
        for token in (
            'model: "Helium"',
            '"Aide au quotidien"',
            'model: "Neon"',
            '"Analyse plus approfondie"',
            'model: "Carbon"',
            '"Code et tâches complexes"',
            '"Bas"',
            '"Moyen"',
            '"Élevé"',
        ):
            self.assertIn(token, models_raw)

        targets_path = os.path.join(ROOT_DIR, "assets", "ai-chat", "targets.yaml")
        with open(targets_path, "r", encoding="utf-8") as fh:
            targets_raw = fh.read()
        for key in ("attachmentMenuButton:", "attachmentFilesItem:", "attachmentNotebooksItem:", "notebookModalContainer:", "notebookModalItem:", "notebookModalAddButton:", "notebookModalCancelButton:"):
            self.assertIn(key, targets_raw)

        webview_js = os.path.join(ROOT_DIR, "src", "webview", "components", "ai-chat-tab.js")
        with open(webview_js, "r", encoding="utf-8") as fh:
            js_raw = fh.read()
        self.assertNotIn("window.prompt(", js_raw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
