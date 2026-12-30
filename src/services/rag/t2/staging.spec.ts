import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createStaging, removeAbandoned, removeStaging, STAGING_MARKER } from './staging.service.ts';

let root = '';
let base = '';
let source = '';

before(async () => {
    root = await mkdtemp(join(tmpdir(), 'vfe-staging-'));
    base = join(root, 'storage', 'rag-staging');
    source = join(root, 'workspace');
    await mkdir(join(source, 'src'), { recursive: true });
    await writeFile(join(source, 'src/a.ts'), 'export const a = 1;\n');
    await writeFile(join(root, 'outside.ts'), 'export const secret = 1;\n');
    await symlink(join(root, 'outside.ts'), join(source, 'src/link.ts'));
});

after(async () => {
    await rm(root, { recursive: true, force: true });
});

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

void test('a staging copy holds the listed regular files and can be removed', async () => {
    const copy = await createStaging(base, source, ['src/a.ts', 'src/link.ts', '../outside.ts']);
    assert.equal(await readFile(join(copy, 'src/a.ts'), 'utf8'), 'export const a = 1;\n');
    assert.deepEqual(await readdir(join(copy, 'src')), ['a.ts']);
    assert.ok(!(await exists(join(base, 'outside.ts'))));
    await removeStaging(base, copy);
    assert.ok(!(await exists(copy)));
    assert.ok(await exists(join(source, 'src/a.ts')));
});

void test('nothing but a marked folder directly inside rag-staging is ever removed', async () => {
    const copy = await createStaging(base, source, ['src/a.ts']);
    const unmarked = join(base, 'copy-unmarked');
    const elsewhere = join(root, 'copy-elsewhere');
    const link = join(base, 'copy-link');
    for (const folder of [unmarked, elsewhere]) {
        await mkdir(folder);
    }
    await writeFile(join(elsewhere, STAGING_MARKER), '1');
    await symlink(elsewhere, link);
    await writeFile(join(copy, 'src', STAGING_MARKER), '1');
    for (const target of [source, homedir(), '/', base, join(base, '..'), join(copy, 'src'), unmarked, elsewhere, link]) {
        await assert.rejects(removeStaging(base, target), /Refusing to remove/, target);
        assert.ok(await exists(target), target);
    }
    // A base that is not the plugin's staging folder is refused, whatever it holds
    await assert.rejects(removeStaging(root, elsewhere), /Refusing to remove/);
    await removeStaging(base, copy);
});

void test('a copy left by a stopped process is removed, one in use is not', async () => {
    const mine = await createStaging(base, source, []);
    const abandoned = await createStaging(base, source, []);
    await writeFile(join(abandoned, STAGING_MARKER), '999999999');
    await removeAbandoned(base);
    assert.deepEqual([await exists(mine), await exists(abandoned)], [true, false]);
    await removeStaging(base, mine);
});
