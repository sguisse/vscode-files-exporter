import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface McpConfigProposal {
    readonly file: string;
    /** What the file holds now; empty when there is none. */
    readonly current: string;
    readonly proposed: string;
}

async function readCurrent(file: string): Promise<string> {
    const stats = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
            return null;
        }
        throw error;
    });
    // A link could lead outside the workspace
    if (stats && !stats.isFile()) {
        throw new Error('.mcp.json is not a regular file, so it is not touched.');
    }
    return stats ? readFile(file, 'utf8') : '';
}

function asObject(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('.mcp.json does not have the expected shape, so it is not touched.');
    }
    return value as Record<string, unknown>;
}

function parse(text: string): Record<string, unknown> {
    try {
        return asObject(JSON.parse(text || '{}'));
    } catch {
        throw new Error('.mcp.json is not a plain JSON object, so it is not touched.');
    }
}

/** The workspace `.mcp.json` with `servers` added; every other entry is kept. Writes nothing. */
export async function proposeMcpConfig(folder: string, servers: Record<string, object>): Promise<McpConfigProposal> {
    const file = join(folder, '.mcp.json');
    const current = await readCurrent(file);
    const config = parse(current);
    const merged = { ...config, mcpServers: { ...asObject(config.mcpServers ?? {}), ...servers } };
    return { file, current, proposed: `${JSON.stringify(merged, null, 2)}\n` };
}

export async function writeMcpConfig(proposal: McpConfigProposal): Promise<void> {
    if (await readCurrent(proposal.file) !== proposal.current) {
        throw new Error('.mcp.json changed since the preview. Run the command again.');
    }
    await writeFile(proposal.file, proposal.proposed);
}
