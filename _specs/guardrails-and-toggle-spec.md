# SPEC: Workspace Removal Guardrails & Toggle Reintegration

## 1. Intent Contract
Ensure that **Files Exporter** safely manages portable multi-format archive exports (YAML, JSON, XML, TOML, TXT, MD) and reversible workspace toggle removal/reintegration without ever allowing irreversible deletion of paths outside the current Git-versioned workspace.

## 2. Invariants
1. **Workspace Boundary**: File or directory removal is strictly blocked if the resolved target path (including symlinks) lies outside `workspaceRoot`.
2. **Git Requirement**: File or directory removal is strictly blocked unless a `.git` directory or worktree `.git` file exists at `workspaceRoot`.
3. **Toggle Flag Gate**: Workspace toggle removal requires `enable_toggled_config_in_workspace: true` in `*-report.json` (`--require-toggle-flag`).
4. **Pre-Removal Recovery**: Workspace toggle removal creates a ZIP recovery snapshot under `<report-dir>/.recovery-snapshots/pre-remove-<UTC>.zip` (`--backup-before-remove`) and surfaces `git_restore_hint` (`git checkout -- .`).
5. **Dynamic Scope Guardrail**: Webview scope warnings in `modal.component.js` resolve the user home directory dynamically from `state.osHome`.
6. **AI Context Security**: Sensitive assets, `.exported-files/`, `.recovery-snapshots/`, and `*-anonymization-map.json` are excluded from IDE AI indexing via `.copilotignore`.

## 3. Implemented Artifacts
- `src/webview/js/components/modal.component.js`: Dynamic `state.osHome` resolution.
- `scripts/files-importer.py`: Added `--require-toggle-flag`, `--backup-before-remove`, `_create_pre_removal_backup()`, and `git_restore_hint`.
- `src/handlers/message.router.ts`: Wired `workspaceRoot`, `--require-toggle-flag`, and `--backup-before-remove` in `handleToggleWorkspaceConfig`; passed `wsPath` to `FileSystemService.clearDirectory`.
- `src/services/export-orchestrator.service.ts`: Delegated override cleanup in `resolveIndexedExportSubdir` to `FileSystemService.clearDirectory(existingMatchDir, workspaceRoot)`.
- `scripts/tests/removal_guardrail_python_test.py`: Added `test_708` (toggle-flag block) and `test_709` (recovery snapshot + Git restore hint).
- `src/test/extension.test.ts`: Added TypeScript unit tests for `PathResolverService.validateSafeRemoval` and `FileSystemService.clearDirectory`.
- `AGENTS.md` & `.copilotignore`: Added verified BMAD context block and security exclusions.

## 4. Verification Commands
```bash
npm run compile
npm test
bash scripts/tests/run-tests.sh
```