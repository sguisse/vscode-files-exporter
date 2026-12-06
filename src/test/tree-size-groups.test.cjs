const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../webview/components/tree-view-tab.js');
const treeModule = new Module(filename, module);
treeModule.filename = filename;
treeModule.paths = module.paths;
const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (parent === treeModule && request.endsWith('vscode.bridge.js')) return { bridge: {} };
    if (parent === treeModule && request.endsWith('popup-extension-conflict.js')) return {};
    if (parent === treeModule && request.endsWith('dom-safe.js')) {
        return { escapeHtml, escapeAttr: text => String(text) };
    }
    return originalLoad.call(this, request, parent, isMain);
};
try {
    treeModule._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText, filename);
} finally {
    Module._load = originalLoad;
}
const { TreeViewTab } = treeModule.exports;

test('size buckets use exclusive binary boundaries and preserve excluded folders', () => {
    const tree = new TreeViewTab();
    tree.viewMode = 'size';
    const thresholds = [5120, 1024, 500, 400, 300, 200, 100, 80, 50, 25, 10];
    const labels = ['>= 5 MB', '>= 1 MB', ...thresholds.slice(2).map(size => `>= ${size} KB`), '< 10 KB'];
    const children = {};
    thresholds.forEach((kb, index) => {
        children[`at-${index}`] = { type: 'file', name: `at-${index}`, size_bytes: kb * 1024, absolute_path: `/at-${index}` };
        children[`below-${index}`] = { type: 'file', name: `below-${index}`, size_bytes: kb * 1024 - 1, absolute_path: `/below-${index}` };
    });
    children.first = { type: 'file', name: 'same', extension: 'js', size_bytes: 0, absolute_path: '/a/same.js' };
    children.second = { type: 'file', name: 'same', extension: 'js', size_bytes: 0, absolute_path: '/b/same.js' };
    children.excluded = { type: 'directory', name: 'excluded', absolute_path: '/excluded', children: {} };

    const grouped = tree.getViewTree({ type: 'directory', children });
    thresholds.forEach((_, index) => {
        assert.ok(grouped.children[labels[index]].children[`at-${index}`]);
        assert.ok(grouped.children[labels[index + 1]].children[`below-${index}`]);
    });
    assert.equal(Object.keys(grouped.children['< 10 KB'].children).length, 3);
    assert.equal(grouped.children['Folders (size unavailable)'].children.excluded.absolute_path, '/excluded');
    assert.equal(tree.getFolderStatsRecursively(grouped).count, 24);

    tree.sortBy = 'name';
    tree.sortDir = 'desc';
    const html = tree.renderTreeHTML(grouped, true, true);
    const positions = [...labels, 'Folders (size unavailable)'].map(label =>
        html.indexOf(escapeHtml(label))
    );
    assert.ok(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])));
    assert.ok(!html.includes('file-cb'));
});
