import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizePath, sqlFacts } from './facts.util.ts';
import type { ModuleContext } from './module-key.util.ts';

const context: ModuleContext = { sourceId: 's', relPath: 'a.ts', packageName: '', module: '', service: 's' };
const tables = (text: string): string[] => sqlFacts(context, text).map((fact) => `${fact.kind} ${fact.key.split(':')[2]}`);

void test('SQL detection ignores prose, CTE names, functions and SQL words', () => {
    assert.deepEqual(tables('Update the file from disk'), []);
    assert.deepEqual(tables('Select a reference from the list'), []);
    assert.deepEqual(tables('delete this branch'), []);
    assert.deepEqual(tables('WITH keys AS (SELECT id FROM ${schema}.links) SELECT * FROM keys, generate_series(1, 2)'),
        ['READS_TABLE links']);
    assert.deepEqual(tables('INSERT INTO chunks(id) VALUES ($1) ON CONFLICT DO UPDATE SET id = $1'),
        ['WRITES_TABLE chunks']);
    assert.deepEqual(tables('update public.orders set total = 1'), ['WRITES_TABLE orders']);
    assert.deepEqual(tables('SELECT 1 FROM ${source.schema_name}.units'), ['READS_TABLE units']);
});

void test('route templates of every framework normalize to the same path', () => {
    for (const path of ['/a/:id', '/a/{id}', '/a/<int:id>', '/a/[id]', '/a/${id}', 'https://host/a/{}?q=1', '${BASE}/a/:id/']) {
        assert.equal(normalizePath(path), '/a/{}', path);
    }
    assert.equal(normalizePath('relative/path'), null);
});
