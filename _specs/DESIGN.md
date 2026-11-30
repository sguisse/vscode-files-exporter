---
name: "Files Exporter VS Code Design System"
description: "Theme-adaptive VS Code Webview design tokens and component contracts for Light, Dark, and High-Contrast accessibility."
colors:
  surface-editor: "var(--vscode-editor-background)"
  surface-sidebar: "var(--vscode-sideBar-background)"
  surface-widget: "var(--vscode-editorWidget-background)"
  surface-input: "var(--vscode-input-background)"
  surface-terminal: "var(--vscode-terminal-background, var(--vscode-editor-background))"
  text-primary: "var(--vscode-foreground)"
  text-muted: "var(--vscode-descriptionForeground)"
  text-link: "var(--vscode-textLink-foreground)"
  text-terminal: "var(--vscode-terminal-foreground, var(--vscode-foreground))"
  border-panel: "var(--vscode-panel-border)"
  border-focus: "var(--vscode-focusBorder)"
  validation-error-bg: "var(--vscode-inputValidation-errorBackground)"
  validation-error-border: "var(--vscode-inputValidation-errorBorder)"
  validation-warning-bg: "var(--vscode-inputValidation-warningBackground)"
  validation-warning-border: "var(--vscode-inputValidation-warningBorder)"
  validation-info-bg: "var(--vscode-inputValidation-infoBackground)"
  validation-info-border: "var(--vscode-inputValidation-infoBorder)"
  status-success: "var(--vscode-testing-iconPassed, #28a745)"
  status-warning: "var(--vscode-editorWarning-foreground, #cca700)"
  status-error: "var(--vscode-errorForeground, #f14c4c)"
typography:
  ui-body:
    fontFamily: "var(--vscode-font-family)"
    fontSize: "12px"
    fontWeight: "400"
    lineHeight: "1.45"
  ui-heading:
    fontFamily: "var(--vscode-font-family)"
    fontSize: "14px"
    fontWeight: "600"
    lineHeight: "1.3"
  code-mono:
    fontFamily: "var(--vscode-editor-font-family)"
    fontSize: "12px"
    fontWeight: "400"
    lineHeight: "1.4"
rounded:
  sm: "2px"
  md: "4px"
  lg: "6px"
  full: "9999px"
  DEFAULT: "4px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
components:
  tooltip:
    background: "var(--vscode-editorHoverWidget-background)"
    foreground: "var(--vscode-editorHoverWidget-foreground)"
    border: "var(--vscode-editorHoverWidget-border)"
  workspace-toggle-btn:
    active-background: "var(--vscode-inputOption-activeBackground)"
    active-border: "var(--vscode-inputOption-activeBorder)"
    active-foreground: "var(--vscode-inputOption-activeForeground)"
---

# 🎨 Files Exporter — Design System Contract (`DESIGN.md`)

## 1. Core Theme Invariant
Every surface, text color, border, validation state, and hover tooltip inside `src/webview/` **MUST** resolve through native VS Code CSS custom properties (`--vscode-*`). Hardcoded hex colors (`#1e1e1e`, `#fff9c4`, `#ffcdd2`, `#f0f0f0`) are prohibited so the extension renders with WCAG 2.1 AA / RGAA 4.1 contrast across:
- VS Code Dark+ / Modern Dark
- VS Code Light+ / Modern Light
- VS Code High-Contrast Dark & High-Contrast Light

## 2. Semantic Validation & Status Tokens
- **Invalid Field (`.field-invalid`):** Uses `--vscode-inputValidation-errorBackground` and `--vscode-inputValidation-errorBorder` with `--vscode-inputValidation-errorForeground`.
- **Unsynchronized Profile / Warning (`.combo-warning`):** Uses `--vscode-inputValidation-warningBackground` and `--vscode-inputValidation-warningBorder`.
- **Active Workspace Toggle (`.workspace-toggle-btn.active`):** Uses `--vscode-inputOption-activeBackground`, `--vscode-inputOption-activeBorder`, and `--vscode-inputOption-activeForeground`.
- **Terminal / Command Preview (`.terminal`):** Uses `--vscode-terminal-background` and `--vscode-terminal-foreground` rather than hardcoded dark backgrounds.

## 3. Component Deprecation Boundary
New components must avoid relying on deprecated `@vscode/webview-ui-toolkit` internal shadow DOM parts (`::part(control)`). Use native semantic HTML (`<button>`, `<dialog>`, `<input>`, `<select>`) styled with `--vscode-*` tokens.