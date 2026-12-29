import { state } from '../core/state.manager.js';
import { bridge } from '../core/vscode.bridge.js';

export const ValidatorService = {
    validateRegexSyntax(val) {
        if (!val || !val.trim()) return null;
        const lines = val.split('\n');
        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#')) {
                try { new RegExp(trimmed); }
                catch (e) { return `Invalid regex on line: "${trimmed}"`; }
            }
        }
        return null;
    },
    isAbsolutePathString(rawPath) {
        if (!rawPath) return false;
        return rawPath.startsWith('/') || rawPath.startsWith('~') || /^[a-zA-Z]:[\\/]/.test(rawPath);
    },
    isPathOutsideWorkspace(rawLine, workspaceRoot) {
        const cleanLine = String(rawLine || '').replace(/^['"]|['"]$/g, '').trim();
        if (!cleanLine || cleanLine.startsWith('#') || !workspaceRoot) return false;

        // Relative paths ("./some/path" or "some/other/path") are resolved against workspaceRoot
        if (!this.isAbsolutePathString(cleanLine)) {
            const normalizedRel = cleanLine.replace(/\\/g, '/');
            // Only external if it explicitly traverses above workspace root
            return normalizedRel === '..' || normalizedRel.startsWith('../');
        }

        // Absolute paths are external UNLESS they contain/start with the current workspace root
        const normTarget = cleanLine.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        const normWs = workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        return !(normTarget === normWs || normTarget.startsWith(`${normWs}/`));
    },
    validatePathList(val) {
        // Always reset path validity state before performing evaluations
        state.pathListInvalid = false;

        if (!val || !val.trim()) {
            state.pathListInvalid = true;
            return "At least one source path is required.";
        }

        // Split paths by structural separators
        const paths = val.split(/[\n,;]/).map(p => p.trim()).filter(p => p);

        // Iterate through paths, if an asynchronous invalid marker exists in payload matching the line item, drop run immediately
        for (const rawPath of paths) {
            if (state.invalidPathsPayload && state.invalidPathsPayload.includes(rawPath)) {
                state.pathListInvalid = true;
                return "The path '" + rawPath + "' does not exist on the local file system.";
            }
        }

        return null;
    },
    validators: {
        pathList: (val) => ValidatorService.validatePathList(val),
        destDir: (val) => val.trim().length > 0 ? null : "Destination directory path is required.",
        baseFilename: (val) => {
            const name = val.trim();
            return name && (/[\\/:*?"<>|\u0000-\u001f]/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name))
                ? "Use a filename without path separators or characters unsupported by common filesystems."
                : null;
        },
        maxFile: (val) => {
            const cleanVal = val.trim();
            if (!cleanVal || isNaN(Number(cleanVal))) return "Must be a strict positive number. No letters allowed.";
            return Number(cleanVal) > 0 ? null : "Must be a positive number greater than 0.";
        },
        maxChunk: (val) => {
            const cleanVal = val.trim();
            if (!cleanVal || isNaN(Number(cleanVal))) return "Must be a strict non-negative number. No letters allowed.";
            return Number(cleanVal) >= 0 ? null : "Must be a non-negative number (0 for unlimited).";
        },
        incPaths: (val) => ValidatorService.validateRegexSyntax(val),
        excPaths: (val) => ValidatorService.validateRegexSyntax(val),
        incExts: (val) => ValidatorService.validateRegexSyntax(val),
        excExts: (val) => ValidatorService.validateRegexSyntax(val),
        filterFileName: (val) => ValidatorService.validateRegexSyntax(val),
        filterFileContent: (val) => ValidatorService.validateRegexSyntax(val)
    },
    ensureFieldWarnWrapper(el) {
        if (!el) return null;
        const existingParent = el.parentElement;
        if (existingParent?.classList.contains('vfe-warn-wrap')) {
            return existingParent;
        }
        const wrap = document.createElement('div');
        const tag = (el.tagName || '').toUpperCase();
        const isCombo = tag === 'VSCODE-DROPDOWN' || tag === 'SELECT';
        const isTextarea = tag === 'VSCODE-TEXT-AREA' || tag === 'TEXTAREA';
        wrap.className = 'vfe-warn-wrap'
            + (isCombo ? ' vfe-warn-wrap-combo' : (isTextarea ? ' vfe-warn-wrap-textarea' : ' vfe-warn-wrap-field'));
        if (el.classList.contains('full-width')) {
            wrap.classList.add('full-width');
        }
        if (el.style.flex) {
            wrap.style.flex = el.style.flex;
            el.style.flex = '';
        } else if (el.style.flexGrow) {
            wrap.style.flexGrow = el.style.flexGrow;
            el.style.flexGrow = '';
        }
        if (el.style.minWidth) {
            wrap.style.minWidth = el.style.minWidth;
            el.style.minWidth = '';
        }
        if (el.style.maxWidth) {
            wrap.style.maxWidth = el.style.maxWidth;
            el.style.maxWidth = '';
        }
        if (el.style.width) {
            wrap.style.width = el.style.width;
        }
        if (isCombo || isTextarea || el.classList.contains('full-width') || wrap.style.flexGrow || wrap.style.flex) {
            wrap.classList.add('vfe-warn-wrap-block');
        }
        el.style.width = '100%';
        const icon = document.createElement('span');
        icon.className = 'codicon codicon-warning vfe-field-warn-icon';
        icon.hidden = true;
        icon.setAttribute('aria-hidden', 'true');
        el.parentNode?.insertBefore(wrap, el);
        wrap.appendChild(el);
        wrap.appendChild(icon);
        return wrap;
    },
    setFieldWarningIcon(el, visible) {
        if (!el) return;
        const wrap = visible
            ? this.ensureFieldWarnWrapper(el)
            : (el.parentElement?.classList.contains('vfe-warn-wrap') ? el.parentElement : null);
        if (!wrap) return;
        const icon = wrap.querySelector(':scope > .vfe-field-warn-icon');
        if (icon) {
            icon.hidden = !visible;
        }
    },
    executeFieldValidation(id, silentMode = false, skipBackend = false) {
        const el = document.getElementById(id);
        if (!el) return true;
        const validator = this.validators[id];
        if (!validator) return true;

        if (id === 'pathList' && !silentMode && !skipBackend) {
            const paths = el.value.split(/[\n,;]/).map(p => p.trim()).filter(p => p);
            bridge.postMessage('checkPaths', { paths });
        }

        const errorMsg = validator(el.value);
        if (errorMsg) {
            if (!silentMode) {
                el.classList.add('field-invalid');
                el.classList.remove('field-warning');
                el.style.removeProperty('--input-background');
                el.style.removeProperty('--background-color');
                el.style.backgroundColor = '';
                this.setFieldWarningIcon(el, false);
                if (!el.hasAttribute('data-orig-tooltip')) el.setAttribute('data-orig-tooltip', el.getAttribute('data-tooltip') || '');
                el.setAttribute('data-tooltip', `⚠️ Error: ${errorMsg}`);
            }
            if (id === 'pathList') state.pathListInvalid = true;
            return false;
        } else {
            el.classList.remove('field-invalid');
            if (el.hasAttribute('data-orig-tooltip')) {
                const originalTooltip = el.getAttribute('data-orig-tooltip');
                if (originalTooltip) el.setAttribute('data-tooltip', originalTooltip);
                else el.removeAttribute('data-tooltip');
                el.removeAttribute('data-orig-tooltip');
            }
            if (id === 'pathList' && !state.invalidPathsPayload?.length) state.pathListInvalid = false;

            if (id === 'destDir' || id === 'pathList') {
                const workspaceRoot = state.defaultSettings?.src || '';
                const linesToCheck = id === 'pathList' ? el.value.split('\n').map(p => p.trim()).filter(p => p) : [el.value.trim()];

                let isOutsideWorkspace = false;
                linesToCheck.forEach(line => {
                    if (this.isPathOutsideWorkspace(line, workspaceRoot)) {
                        isOutsideWorkspace = true;
                    }
                });

                let baseTooltip = el.getAttribute('data-tooltip') || '';
                const warningMsg = "⚠️ You reference a folder outside current Workspace";
                baseTooltip = baseTooltip.replace(new RegExp('(?:<br\\s*/?>|\\s)*' + warningMsg.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'g'), '').trim();

                if (isOutsideWorkspace && linesToCheck.length > 0 && linesToCheck[0] !== '') {
                    el.style.removeProperty('--input-background');
                    el.style.removeProperty('--background-color');
                    el.style.backgroundColor = '';
                    el.classList.add('field-warning');
                    this.setFieldWarningIcon(el, true);

                    const finalTooltip = baseTooltip ? `${baseTooltip}<br/>${warningMsg}` : warningMsg;
                    el.setAttribute('data-tooltip', finalTooltip);
                } else {
                    el.style.removeProperty('--input-background');
                    el.style.removeProperty('--background-color');
                    el.style.backgroundColor = '';
                    el.classList.remove('field-warning');
                    this.setFieldWarningIcon(el, false);

                    if (baseTooltip) {
                        el.setAttribute('data-tooltip', baseTooltip);
                    } else {
                        el.removeAttribute('data-tooltip');
                    }
                }
            }
            return true;
        }
    },
    clearAllValidationStyles() {
        Object.keys(this.validators).forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.classList.remove('field-invalid');
                el.classList.remove('field-warning');
                this.setFieldWarningIcon(el, false);
                el.style.removeProperty('--input-background');
                el.style.removeProperty('--background-color');
                el.style.backgroundColor = '';
                if (el.hasAttribute('data-orig-tooltip')) {
                    const originalTooltip = el.getAttribute('data-orig-tooltip');
                    if (originalTooltip) el.setAttribute('data-tooltip', originalTooltip);
                    else el.removeAttribute('data-tooltip');
                    el.removeAttribute('data-orig-tooltip');
                }

                let currentTooltip = el.getAttribute('data-tooltip') || '';
                const warningMsg = "⚠️ You reference a folder outside current Workspace";
                currentTooltip = currentTooltip.replace(new RegExp('(?:<br\\s*/?>|\\s)*' + warningMsg.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'g'), '').trim();
                if (currentTooltip) {
                    el.setAttribute('data-tooltip', currentTooltip);
                } else {
                    el.removeAttribute('data-tooltip');
                }
            }
        });
        state.pathListInvalid = false;
        state.invalidPathsPayload = [];
    }
};