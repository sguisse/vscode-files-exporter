import { escapeHtml, escapeAttr } from '../js/core/dom-safe.js';

export class FilesTab {
    buildIconHtml(iconSpec, fallback = '📄') {
        const raw = (iconSpec || '').trim();
        if (!raw) return fallback;
        if (/^(https?:\/\/|data:image\/)/i.test(raw)) {
            return `<img src="${escapeAttr(raw)}" alt="report icon" style="max-width: 18px; max-height: 18px; object-fit: contain; vertical-align: middle;" />`;
        }
        return `<span>${escapeHtml(raw)}</span>`;
    }

    render(files, destDir, onFileClick, onFinderClick, isSplitActive, totalSourceFiles = 0, reportIcon = '') {
        const lists = {
            'exports': document.getElementById('exportedFilesList'),
            'logs': document.getElementById('logsList'),
            'reports': document.getElementById('reportsList'),
            'manifests': document.getElementById('manifestsList')
        };

        const cleanDestDir = (destDir || '').replace(/[\\/]$/, '');
        const sep = cleanDestDir.includes('\\') ? '\\' : '/';

        const exportItems = files['exports'] || [];
        const titleEl = document.getElementById('exportedFilesTitle');
        if (titleEl) {
            titleEl.textContent = `📂 Exported Files (${exportItems.length} / ${totalSourceFiles})`;
        }

        const colorPalette = [
            'var(--vscode-textLink-foreground)',
            'var(--vscode-charts-orange)',
            'var(--vscode-charts-purple)',
            'var(--vscode-charts-green)',
            'var(--vscode-charts-blue)'
        ];

        for (const key in lists) {
            const listEl = lists[key];
            if (!listEl) continue;

            const fileItems = [...(files[key] || [])];

            if (fileItems.length === 0) {
                listEl.innerHTML = '<div style="padding: 6px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No files generated</div>';
                continue;
            }

            fileItems.sort((a, b) => {
                const nameA = a.split(/[\\/]/).pop() || '';
                const nameB = b.split(/[\\/]/).pop() || '';
                return nameA.localeCompare(nameB);
            });

            let currentPaletteIndex = 0;
            let lastSemanticType = '';

            listEl.innerHTML = fileItems.map(item => {
                const fileName = item.split(/[\\/]/).pop() || '';
                const isAbsolute = /^([a-zA-Z]:[\\/]|\/)/.test(item);
                const fullPath = isAbsolute ? item : `${cleanDestDir}${sep}${fileName}`;
                const safePathAttr = escapeAttr(fullPath);
                const safeFileName = escapeHtml(fileName);

                const match = fileName.match(/.+-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_(.+)_\d+\.\w+$/);
                const currentSemanticType = match ? match[1] : 'unknown';

                if (isSplitActive && key === 'exports') {
                    if (lastSemanticType !== '' && currentSemanticType !== lastSemanticType) {
                        currentPaletteIndex = (currentPaletteIndex + 1) % colorPalette.length;
                    }
                    lastSemanticType = currentSemanticType;
                }

                const displayTextColor = (isSplitActive && key === 'exports')
                    ? colorPalette[currentPaletteIndex]
                    : 'var(--vscode-textLink-foreground)';

                let itemIcon = '📄';
                if (key === 'reports') {
                    itemIcon = this.buildIconHtml(reportIcon, '📄');
                } else if (key === 'manifests') {
                    if (fileName.endsWith('-anonymization-map.json')) itemIcon = '🔒';
                    else if (fileName.endsWith('-ai-context.md')) itemIcon = '🧠';
                    else if (fileName.endsWith('-excluded-tree.json')) itemIcon = '🚫';
                    else if (fileName.endsWith('-exported-tree.json') || fileName.endsWith('-tree.json')) itemIcon = '🌲';
                }

                return `
                    <div style="padding: 2px 6px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--vscode-panel-border);" class="file-item-row">
                        <div style="cursor: pointer; display: flex; align-items: center; gap: 6px; flex-grow: 1; padding: 4px 0;"
                             class="file-link-item"
                             data-path="${safePathAttr}"
                             title="${safePathAttr}">
                            ${itemIcon} <span style="color: ${displayTextColor}; font-size: 12px; font-family: var(--vscode-editor-font-family); font-weight: 500;">${safeFileName}</span>
                        </div>
                        <vscode-button appearance="icon" class="btn-reveal-finder tooltip-right" data-path="${safePathAttr}" data-tooltip="Reveal this file in OS Explorer" style="height: 22px; width: 22px; flex-shrink: 0;">📂</vscode-button>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.file-link-item').forEach(item => {
                item.addEventListener('click', () => {
                    const pathToOpen = item.getAttribute('data-path');
                    if (pathToOpen) onFileClick(pathToOpen);
                });
                const span = item.querySelector('span');
                item.addEventListener('mouseenter', () => { if (span) span.style.textDecoration = 'underline'; });
                item.addEventListener('mouseleave', () => { if (span) span.style.textDecoration = 'none'; });
            });

            listEl.querySelectorAll('.btn-reveal-finder').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const pathToReveal = btn.getAttribute('data-path');
                    if (pathToReveal) onFinderClick(pathToReveal);
                });
            });
        }
    }

    clear() {
        ['exportedFilesList', 'logsList', 'reportsList', 'manifestsList'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = '';
        });
        const titleEl = document.getElementById('exportedFilesTitle');
        if (titleEl) titleEl.textContent = '📂 Exported Files';
    }
}