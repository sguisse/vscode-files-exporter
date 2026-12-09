import { bridge } from '../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../js/core/dom-safe.js';

export class ImportLazyTree {
    constructor(pageSize = 50) {
        this.pageSize = pageSize;
        this.treeViewMode = 'standard';
    }

    setTreeViewMode(mode) {
        this.treeViewMode = mode === 'extension' ? 'extension' : 'standard';
    }

    renderRoot(rootNode) {
        const container = document.getElementById('import-lazy-tree');
        if (!container) return;

        const rootKey = JSON.stringify([]);
        container.innerHTML = `
            <div class="tree-folder expanded" data-node-path='${escapeAttr(rootKey)}' data-loaded="true">
                <div class="tree-folder-header">
                    <span class="tree-toggle">▶</span>
                    <span class="tree-icon">📁</span>
                    <span class="tree-name" style="font-weight: 600;">${escapeHtml(rootNode.name)}</span>
                    <span style="margin-left: 6px; font-size: 11px; color: var(--vscode-descriptionForeground);">(${rootNode.totalCount} items)</span>
                </div>
                <div class="tree-children"></div>
            </div>
        `;

        const rootHeader = container.querySelector('.tree-folder-header');
        rootHeader?.addEventListener('click', () => {
            container.querySelector('.tree-folder')?.classList.toggle('expanded');
        });

        this.appendChildren({
            nodePath: [],
            children: rootNode.children || [],
            totalCount: rootNode.totalCount || 0,
            offset: 0,
            hasMore: Boolean(rootNode.hasMore),
            viewMode: this.treeViewMode
        });
    }

    appendChildren(payload) {
        const container = document.getElementById('import-lazy-tree');
        if (!container) return;

        const pathKey = JSON.stringify(payload.nodePath || []);
        if (pathKey === '[]' && (payload.offset || 0) === 0 && !container.querySelector('.tree-folder[data-node-path="[]"]')) {
            this.renderRoot({
                name: payload.rootName || (this.treeViewMode === 'extension' ? 'Workspace grouped by Extension' : 'Workspace'),
                children: payload.children || [],
                totalCount: payload.totalCount || 0,
                hasMore: Boolean(payload.hasMore)
            });
            return;
        }

        const folderEl = Array.from(container.querySelectorAll('.tree-folder')).find(
            (el) => el.getAttribute('data-node-path') === pathKey
        );
        if (!folderEl) return;

        const childrenEl = folderEl.querySelector(':scope > .tree-children');
        if (!childrenEl) return;

        childrenEl.querySelector('.import-tree-loading')?.remove();
        childrenEl.querySelector('.import-tree-load-more')?.remove();
        folderEl.setAttribute('data-loaded', 'true');

        const items = Array.isArray(payload.children) ? payload.children : [];
        items.forEach((child) => {
            if (child.type === 'directory') {
                const childPathKey = JSON.stringify(child.nodePath);
                const div = document.createElement('div');
                div.className = 'tree-folder';
                div.setAttribute('data-node-path', childPathKey);
                div.setAttribute('data-loaded', 'false');
                div.innerHTML = `
                    <div class="tree-folder-header">
                        <span class="tree-toggle">▶</span>
                        <span class="tree-icon">📁</span>
                        <span class="tree-name">${escapeHtml(child.name)}</span>
                        <span style="margin-left: 6px; font-size: 11px; color: var(--vscode-descriptionForeground);">(${child.childCount})</span>
                    </div>
                    <div class="tree-children"></div>
                `;

                const header = div.querySelector('.tree-folder-header');
                header?.addEventListener('click', () => {
                    const isExpanding = !div.classList.contains('expanded');
                    div.classList.toggle('expanded');
                    if (isExpanding && div.getAttribute('data-loaded') !== 'true') {
                        const subContainer = div.querySelector(':scope > .tree-children');
                        if (subContainer) {
                            subContainer.innerHTML = '<div class="import-tree-loading" style="padding: 2px 14px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Loading...</div>';
                        }
                        bridge.postMessage('loadImportTreeChildren', {
                            nodePath: child.nodePath,
                            offset: 0,
                            limit: this.pageSize,
                            viewMode: this.treeViewMode
                        });
                    }
                });

                childrenEl.appendChild(div);
            } else {
                const fullName = child.extension && child.extension !== 'no_ext'
                    ? `${child.name}.${child.extension}`
                    : child.name;
                const div = document.createElement('div');
                div.className = 'tree-item';
                div.innerHTML = `
                    <span class="tree-icon">📄</span>
                    <span class="import-tree-file-link" style="color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: underline;">${escapeHtml(fullName)}</span>
                    <vscode-button appearance="icon" class="import-tree-file-reveal" style="height: 18px; width: 18px; margin-left: 8px;" title="Reveal in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                `;
                div.querySelector('.import-tree-file-link')?.addEventListener('click', () => {
                    if (child.absolute_path) bridge.postMessage('openFile', { path: child.absolute_path });
                });
                div.querySelector('.import-tree-file-reveal')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (child.absolute_path) bridge.postMessage('openFinder', { path: child.absolute_path });
                });
                childrenEl.appendChild(div);
            }
        });

        if (payload.hasMore) {
            const nextOffset = (payload.offset || 0) + items.length;
            const remaining = (payload.totalCount || 0) - nextOffset;
            const moreBtn = document.createElement('div');
            moreBtn.className = 'import-tree-load-more';
            moreBtn.style.cssText = 'padding: 4px 14px;';
            moreBtn.innerHTML = `<vscode-button appearance="secondary" style="font-size: 11px;">Load more (${remaining} remaining)...</vscode-button>`;
            moreBtn.querySelector('vscode-button')?.addEventListener('click', () => {
                moreBtn.innerHTML = '<span style="font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Loading more...</span>';
                bridge.postMessage('loadImportTreeChildren', {
                    nodePath: payload.nodePath || [],
                    offset: nextOffset,
                    limit: this.pageSize,
                    viewMode: this.treeViewMode
                });
            });
            childrenEl.appendChild(moreBtn);
        }
    }
}