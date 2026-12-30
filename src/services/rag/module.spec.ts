import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { declaredModules, detectModules } from './module.service.ts';

let root = '';

before(async () => {
    root = await mkdtemp(join(tmpdir(), 'vfe-modules-'));
});

after(async () => {
    await rm(root, { recursive: true, force: true });
});

/** Writes one workspace in its own folder and lists its modules as `path=tool`. */
async function modulesOf(files: Readonly<Record<string, string>>, relPaths: readonly string[]): Promise<string[]> {
    const workspace = await mkdtemp(join(root, 'ws-'));
    for (const [name, text] of Object.entries(files)) {
        await writeFile(join(workspace, name), text);
    }
    const modules = detectModules(relPaths, await declaredModules(workspace));
    return modules.map((module) => `${module.path}=${module.buildTool}`).sort();
}

void test('settings.gradle names modules, over several lines and not from comments', async () => {
    const settings = [
        "// include ':line'",
        "/* include ':block' */",
        "def filter = '**/*.kt'",
        'include(":app",',
        '        ":libs:core")',
        "include ':tools', // trailing",
        "        ':docs'",
        "includeBuild 'build-logic'",
        ''
    ].join('\n');
    const relPaths = ['app', 'libs/core', 'tools', 'docs', 'line', 'block', 'build-logic'].map((dir) => `${dir}/A.java`);
    assert.deepEqual(await modulesOf({ 'settings.gradle': settings }, relPaths), [
        'app=gradle', 'docs=gradle', 'libs/core=gradle', 'tools=gradle'
    ]);
});

void test('tsconfig references name folders, also when they point at a file in a commented tsconfig', async () => {
    const tsconfig = [
        '{',
        '  // "references": [{ "path": "./old" }],',
        '  "compilerOptions": { "paths": { "@/*": ["src/*"] } },',
        '  "references": [{ "path": "./tools/gen" }, /* lib */ { "path": "./lib/tsconfig.build.json" }],',
        '}'
    ].join('\n');
    const relPaths = ['tools/gen/a.ts', 'lib/tsconfig.build.json', 'old/a.ts'];
    assert.deepEqual(await modulesOf({ 'tsconfig.json': tsconfig }, relPaths), ['lib=typescript', 'tools/gen=typescript']);
});

void test('npm and pnpm workspaces name their packages and no other folder', async () => {
    const relPaths = ['packages/a/package.json', 'packages/a/src/main/x.ts', 'packages/a/test/x.ts', 'src/x.ts'];
    const pnpm = { 'pnpm-workspace.yaml': 'packages:\n  - packages/**\nonlyBuiltDependencies:\n  - src\n' };
    assert.deepEqual(await modulesOf(pnpm, relPaths), ['packages/a=npm']);
    const npm = { 'package.json': JSON.stringify({ workspaces: ['packages/**'] }) };
    assert.deepEqual(await modulesOf(npm, relPaths), ['packages/a=npm']);
});

void test('a hostile workspace file cannot stall module detection', async () => {
    const files = {
        'package.json': JSON.stringify({ workspaces: [`${'**a'.repeat(5)}!`] }),
        'pnpm-workspace.yaml': '\n'.repeat(40_000),
        'settings.gradle': `${'\n'.repeat(20_000)}${'/*'.repeat(10_000)}${'include '.repeat(2_000)}`,
        'tsconfig.json': '"references": ['.repeat(6_000)
    };
    const started = Date.now();
    await modulesOf(files, [`${'a'.repeat(120)}/f.ts`]);
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
});

void test('a workspace file that is a link is never read', async () => {
    const linked = join(root, 'linked');
    await mkdir(linked);
    await writeFile(join(root, 'outside.gradle'), "include ':secret'\n");
    await symlink(join(root, 'outside.gradle'), join(linked, 'settings.gradle'));
    assert.deepEqual(await declaredModules(linked), []);
});
