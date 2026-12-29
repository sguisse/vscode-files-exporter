import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Usage: node copy-rag-assets.mjs [outDir]. Gathers the SQL and WASM files the RAG worker loads at runtime.
const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = resolve(process.argv[2] ?? join(root, 'dist', 'rag'));
const assets = [
    ...['catalog.sql', 'source.sql', 'gc.sql'].map((name) => join(root, 'src', 'services', 'rag', 'schema', name)),
    require.resolve('web-tree-sitter/web-tree-sitter.wasm'),
    require.resolve('tree-sitter-javascript/tree-sitter-javascript.wasm'),
    require.resolve('tree-sitter-typescript/tree-sitter-typescript.wasm'),
    require.resolve('tree-sitter-typescript/tree-sitter-tsx.wasm'),
    require.resolve('tree-sitter-java/tree-sitter-java.wasm'),
    require.resolve('tree-sitter-python/tree-sitter-python.wasm')
];

mkdirSync(outDir, { recursive: true });
for (const asset of assets) {
    copyFileSync(asset, join(outDir, asset.split(/[\\/]/).pop()));
}
