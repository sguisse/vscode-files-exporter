export const ONE_MB_BYTES = 1024 * 1024;

export const SIZE_GROUPS = [
    [5 * ONE_MB_BYTES, '>= 5 MB'],
    [ONE_MB_BYTES, '>= 1 MB'],
    ...[500, 400, 300, 200, 100, 80, 50, 25, 10].map(kb => [kb * 1024, `>= ${kb} KB`]),
    [0, '< 10 KB']
];

export function formatSize(bytes) {
    const safeBytes = Number(bytes) || 0;
    if (safeBytes >= ONE_MB_BYTES) {
        return `${(safeBytes / ONE_MB_BYTES).toFixed(2)} MB`;
    }
    const kb = safeBytes / 1024;
    return `${kb > 0 && kb < 0.1 ? '0.1' : kb.toFixed(1)} KB`;
}

export function getFolderStatsRecursively(node) {
    if (!node) return { count: 0, sizeBytes: 0 };
    if (node.type === 'file') {
        return { count: 1, sizeBytes: Number(node.size_bytes) || 0 };
    }
    if (!node.children) return { count: 0, sizeBytes: 0 };
    return Object.values(node.children).reduce(
        (acc, child) => {
            const childStats = getFolderStatsRecursively(child);
            acc.count += childStats.count;
            acc.sizeBytes += childStats.sizeBytes;
            return acc;
        },
        { count: 0, sizeBytes: 0 }
    );
}

export function escapeRegexSegment(segment) {
    return String(segment || '').replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
}

export function buildExclusionRegex(rawPath, isFolder, treeManifest, maxParents) {
    const cleanPath = String(rawPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const root = (treeManifest?.absolute_path || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const rel = (root && cleanPath.startsWith(root))
        ? cleanPath.slice(root.length).replace(/^\/+/, '')
        : cleanPath.replace(/^\/+/, '');

    const segments = rel.split('/').filter(Boolean);
    if (segments.length === 0) return '';

    // Folders always use the full relative path; MaxParent only shortens file patterns.
    const keepCount = isFolder ? segments.length : Math.min(segments.length, maxParents + 1);
    const selectedSegments = segments.slice(segments.length - keepCount);
    const escapedPath = selectedSegments.map((s) => escapeRegexSegment(s)).join('/');

    return isFolder
        ? `.*/${escapedPath}(?:/.*)?$`
        : `.*/${escapedPath}$`;
}

export function buildSizeTree(rootNode) {
    const root = { name: 'Workspace grouped by Size', type: 'directory', children: {}, synthetic: true };
    const addToGroup = (node, label, order) => {
        if (!root.children[label]) {
            root.children[label] = { name: label, type: 'directory', children: {}, synthetic: true, groupOrder: order };
        }
        const name = node.type === 'file' && node.extension && node.extension !== 'no_ext'
            ? `${node.name}.${node.extension}` : node.name;
        const children = root.children[label].children;
        const key = children[name] ? `${name} (${node.absolute_path || ''})` : name;
        children[key] = node;
    };
    const traverse = (node, isRoot = false) => {
        if (node.type === 'file') {
            const index = SIZE_GROUPS.findIndex(([minimum]) => Math.max(0, Number(node.size_bytes) || 0) >= minimum);
            addToGroup(node, SIZE_GROUPS[index][1], index);
        } else if (node.children && Object.keys(node.children).length > 0) {
            Object.values(node.children).forEach(child => traverse(child));
        } else if (!isRoot) {
            addToGroup(node, 'Folders (size unavailable)', SIZE_GROUPS.length);
        }
    };
    traverse(rootNode, true);
    return root;
}

export function buildExtensionTree(rootNode) {
    const extRoot = { name: 'Workspace grouped by Extension', type: 'directory', children: {}, absolute_path: rootNode.absolute_path };

    const traverse = (node) => {
        if (node.type === 'file') {
            const ext = node.extension || 'no_ext';
            if (!extRoot.children[ext]) {
                extRoot.children[ext] = { name: ext, type: 'directory', children: {}, absolute_path: '' };
            }
            const fullName = ext === 'no_ext' ? node.name : `${node.name}.${ext}`;
            const uniqueKey = extRoot.children[ext].children[fullName]
                ? `${fullName} (${node.absolute_path || ''})`
                : fullName;
            extRoot.children[ext].children[uniqueKey] = node;
        } else if (node.children) {
            Object.values(node.children).forEach(traverse);
        }
    };
    traverse(rootNode);
    return extRoot;
}

export function getViewTree(rootNode, viewMode) {
    if (viewMode === 'extension') return buildExtensionTree(rootNode);
    if (viewMode === 'size') return buildSizeTree(rootNode);
    return rootNode;
}