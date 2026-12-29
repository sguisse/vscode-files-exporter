import { existsSync, realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export const PROPOSALS_FILE = '.vscode/files-exporter.rag.json';
const MAX_BYTES = 64 * 1024;
const MAX_PROPOSALS = 20;

/**
 * External folders a repository asks to index. They are only proposals: each needs approval on this
 * machine, and `resolveSources` still refuses unsafe roots.
 */
export async function readProposals(folder: string): Promise<string[]> {
    const file = join(folder, PROPOSALS_FILE);
    const stats = await lstat(file).catch(() => null);
    if (!stats) {
        return [];
    }
    if (!stats.isFile() || stats.size > MAX_BYTES) {
        throw new Error(`${PROPOSALS_FILE} must be a regular file under ${MAX_BYTES / 1024} KB.`);
    }
    let declared: unknown;
    try {
        declared = (JSON.parse(await readFile(file, 'utf8')) as { externalSources?: unknown } | null)?.externalSources;
    } catch {
        throw new Error(`${PROPOSALS_FILE} is not valid JSON.`);
    }
    const paths = Array.isArray(declared) ? declared.filter((item): item is string => typeof item === 'string') : [];
    return paths.slice(0, MAX_PROPOSALS)
        .map((path) => resolve(folder, path))
        .filter((path) => existsSync(path))
        .map((path) => realpathSync(path));
}
