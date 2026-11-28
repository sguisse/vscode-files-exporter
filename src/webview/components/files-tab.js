export class FilesTab {
    buildIconHtml(iconSpec, fallback = '📄') {
        const raw = (iconSpec || '').trim();
        if (!raw) return fallback;
        if (/^https?:\/\//i.test(raw) || raw.startsWith('data:image/')) {
            const safeUrl = raw.replace(/"/g, '&quot;');
            return `<img src="${safeUrl}" alt="report icon" style="width: 14px; height: 14px; object-fit: contain; vertical-align: middle;" />`;
        }
        const safeText = raw.replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<span>${safeText}</span>`;
    }

    // ✨ Appended totalSourceFiles and reportIcon as optional input parameters
    render(files, destDir, onFileClick, onFinderClick, isSplitActive, totalSourceFiles = 0, reportIcon = '') {
        const lists = {
            'exports': document.getElementById('exportedFilesList'),
            'logs': document.getElementById('logsList'),
            'reports': document.getElementById('reportsList')
        };

        const cleanDestDir = (destDir || '').replace(/[\\/]$/, '');
        const sep = cleanDestDir.includes('\\') ? '\\' : '/';

        let exportItems = files['exports'] || [];

        // ✨ Dynamically update the section header title metric text
        const titleEl = document.getElementById('exportedFilesTitle');
        if (titleEl) {
            titleEl.textContent = `📂 Exported Files (${exportItems.length} / ${totalSourceFiles})`;
        }

        // Stable thematic VS Code color palette
        const colorPalette = [
            'var(--vscode-textLink-foreground)',       // Blue
            'var(--vscode-charts-orange)',             // Orange
            'var(--vscode-charts-purple)',             // Purple
            'var(--vscode-charts-green)',              // Green
            'var(--vscode-charts-blue)'                // Light Blue
        ];

        for (const key in lists) {
            const listEl = lists[key];
            if (!listEl) continue;

            let fileItems = files[key] || [];

            if (fileItems.length === 0) {
                listEl.innerHTML = '<div style="padding: 6px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No files generated</div>';
                continue;
            }

            // Alphabetical sorting by filename
            fileItems.sort((a, b) => {
                const nameA = a.split(/[\\/]/).pop() || '';
                const nameB = b.split(/[\\/]/).pop() || '';
                return nameA.localeCompare(nameB);
            });

            let currentPaletteIndex = 0;
            let lastSemanticType = '';

            listEl.innerHTML = fileItems.map(item => {
                const fileName = item.split(/[\\/]/).pop() || '';
                const fullPath = `${cleanDestDir}${sep}${fileName}`;
                const escapedPath = fullPath.replace(/\\/g, '\\\\');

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

                const itemIcon = key === 'reports' ? this.buildIconHtml(reportIcon, '📄') : '📄';

                return `
                    <div style="padding: 2px 6px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--vscode-panel-border);" class="file-item-row">
                        <div style="cursor: pointer; display: flex; align-items: center; gap: 6px; flex-grow: 1; padding: 4px 0;"
                             class="file-link-item"
                             data-path="${escapedPath}"
                             title="${fullPath}">
                            ${itemIcon} <span style="color: ${displayTextColor}; font-size: 12px; font-family: var(--vscode-editor-font-family); font-weight: 500;">${fileName}</span>
                        </div>
                        <vscode-button appearance="icon" class="btn-reveal-finder tooltip-right" data-path="${escapedPath}" data-tooltip="Reveal this file in OS Explorer" style="height: 22px; width: 22px; flex-shrink: 0;">📂</vscode-button>
                    </div>
                `;
            }).join('');

            // Event re-wiring
            listEl.querySelectorAll('.file-link-item').forEach(item => {
                item.addEventListener('click', () => {
                    const pathToOpen = item.getAttribute('data-path');
                    if (pathToOpen) onFileClick(pathToOpen);
                });
                const span = item.querySelector('span');
                item.addEventListener('mouseenter', () => { if(span) span.style.textDecoration = 'underline'; });
                item.addEventListener('mouseleave', () => { if(span) span.style.textDecoration = 'none'; });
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
        ['exportedFilesList', 'logsList', 'reportsList'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = '';
        });
        // Reset the title back to its standard static representation text on clear layouts
        const titleEl = document.getElementById('exportedFilesTitle');
        if (titleEl) titleEl.textContent = '📂 Exported Files';
    }
}