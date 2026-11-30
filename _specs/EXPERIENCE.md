# 🧭 Files Exporter — User Experience & Accessibility Contract (`EXPERIENCE.md`)

## 1. Primary User Journeys
1. **Export Context Bundle:** Select source paths (or add open files / Git diff / stack-trace files), apply filters or secret guardrails, preview token/cost impact, and click **RUN EXPORT**.
2. **Import & Reintegrate Archive:** Browse `*-report.json` archives in the **Import** tab, inspect KPIs and lazy-loaded tree contents, preview changes, and extract into the current workspace or a custom directory.
3. **Dynamic Workspace Kit Toggles:** Toggle `enable_toggled_config_in_workspace` kits ON (extract) or OFF (guarded removal with `.git` verification, dirty-tree protection, and `.recovery-snapshots/` ZIP backup).

## 2. Safety & Confirmation Gates
- **External Path Deletion:** Hard-blocked at both TypeScript (`PathResolverService.validateSafeRemoval`) and Python (`files-importer.py --workspace-root`) layers.
- **Non-Git Workspace Removal:** Hard-blocked unless `.git` exists at the active workspace root.
- **Dirty Git Working Tree:** Removal or extraction targeting modified/untracked files halts with exit code `4` unless explicitly confirmed with `--force` (which stages a pre-remove/pre-overwrite ZIP snapshot first).
- **Non-Structured Format Toggle:** `txt` and `md` exports cannot be toggled/reintegrated and are rejected by `--require-toggle-flag`.

## 3. Accessibility Requirements (WCAG 2.1 AA & Decathlon RGAA 4.1)
- **Keyboard Navigation:** Every interactive control (buttons, checkboxes, tabs, tree items, modals) must be reachable via `Tab` / `Shift+Tab` and activatable via `Enter` / `Space`.
- **Modal Dialogs:** All modals must use native `<dialog>` elements (`showModal()`) with `aria-labelledby`, automatic focus trapping, `Escape` dismissal, and focus restoration to the triggering element on close.
- **Icon-Only Controls:** Every icon-only button must declare an explicit `aria-label`.
- **Toggle State Semantics:** Workspace toggle buttons must expose `aria-pressed="true|false"` in addition to visual styling.
- **Tooltips:** Custom tooltips (`[data-tooltip]`) must trigger on both pointer hover (`mousemove`) and keyboard focus (`focusin` / `focusout`).
- **Live Announcements:** Export/import completion and error states must announce via an `aria-live="polite"` status region.