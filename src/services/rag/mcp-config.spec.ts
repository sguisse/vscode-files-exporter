import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { proposeMcpConfig, writeMcpConfig } from './mcp-config.service.ts';

const SERVERS = { 'files-exporter-rag': { command: 'node', args: ['server.js'] } };
let root = '';

before(async () => {
    root = await mkdtemp(join(tmpdir(), 'vfe-mcp-'));
});

after(async () => {
    await rm(root, { recursive: true, force: true });
});

const workspace = (): Promise<string> => mkdtemp(join(root, 'ws-'));

void test('the preview keeps other servers and settings, and nothing is written before confirming', async () => {
    const folder = await workspace();
    const before = JSON.stringify({ inputs: [], mcpServers: { other: { command: 'x' }, 'files-exporter-rag': {} } });
    await writeFile(join(folder, '.mcp.json'), before);
    const proposal = await proposeMcpConfig(folder, SERVERS);
    assert.equal(proposal.current, before);
    assert.equal(await readFile(join(folder, '.mcp.json'), 'utf8'), before);
    await writeMcpConfig(proposal);
    assert.deepEqual(JSON.parse(await readFile(join(folder, '.mcp.json'), 'utf8')), {
        inputs: [], mcpServers: { other: { command: 'x' }, ...SERVERS }
    });
    const created = await proposeMcpConfig(await workspace(), SERVERS);
    assert.equal(created.current, '');
    assert.deepEqual(JSON.parse(created.proposed), { mcpServers: SERVERS });
});

void test('a file that cannot be merged, a link, or a change since the preview is never overwritten', async () => {
    for (const text of ['{ // comment\n}', '[]', '{"mcpServers": []}']) {
        const folder = await workspace();
        await writeFile(join(folder, '.mcp.json'), text);
        await assert.rejects(proposeMcpConfig(folder, SERVERS), /\.mcp\.json/);
    }
    const linked = await workspace();
    await writeFile(join(root, 'outside.json'), '{}');
    await symlink(join(root, 'outside.json'), join(linked, '.mcp.json'));
    await assert.rejects(proposeMcpConfig(linked, SERVERS), /regular file/);

    const changed = await workspace();
    const proposal = await proposeMcpConfig(changed, SERVERS);
    await writeFile(join(changed, '.mcp.json'), '{"mcpServers":{}}');
    await assert.rejects(writeMcpConfig(proposal), /changed since the preview/);
    assert.equal(await readFile(join(changed, '.mcp.json'), 'utf8'), '{"mcpServers":{}}');
});
