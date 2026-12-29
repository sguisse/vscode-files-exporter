import { execFile } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';
import ignore from 'ignore';

const execFileAsync = promisify(execFile);
const MAX_FILE_BYTES = 1024 * 1024;
const LANGUAGES: Readonly<Record<string, string>> = {
    '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'tsx',
    '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
    '.java': 'java', '.py': 'python', '.json': 'config', '.yaml': 'config', '.yml': 'config',
    '.xml': 'config', '.toml': 'config', '.gradle': 'config', '.kts': 'config', '.properties': 'config',
    '.sql': 'sql', '.md': 'docs', '.mmd': 'docs', '.tf': 'iac'
};
const SENSITIVE_NAME = /^(\.env.*|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
/** Minified bundles drown search results and carry no readable symbols. */
const MINIFIED_NAME = /\.min\.[cm]?js$/i;

export interface InventoryFile {
    readonly relPath: string;
    readonly language: string;
    readonly sizeBytes: number;
    readonly mtimeMs: number;
}

export async function git(root: string, args: readonly string[]): Promise<string | null> {
    try {
        const { stdout } = await execFileAsync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 });
        return stdout;
    } catch {
        return null;
    }
}

/** Indexable files under `root`, honouring Git ignore rules and the root `.ragignore`. */
export async function listSourceFiles(root: string): Promise<InventoryFile[]> {
    const tracked = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    const rules = ignore().add(await readOptional(join(root, '.ragignore')));
    if (tracked === null) {
        rules.add(await readOptional(join(root, '.gitignore')));
    }
    const candidates = tracked === null ? await walk(root, '') : [...new Set(tracked.split('\0').filter(Boolean))];
    const files: InventoryFile[] = [];
    for (const relPath of candidates.filter((path) => !rules.ignores(path)).sort()) {
        const file = await describeFile(root, relPath);
        if (file) {
            files.push(file);
        }
    }
    return files;
}

async function describeFile(root: string, relPath: string): Promise<InventoryFile | null> {
    const language = LANGUAGES[extname(relPath).toLowerCase()];
    const name = basename(relPath);
    if (!language || SENSITIVE_NAME.test(name) || MINIFIED_NAME.test(name)) {
        return null;
    }
    // lstat: a symlink could point outside the approved source
    const stats = await lstat(join(root, relPath)).catch(() => null);
    if (!stats?.isFile() || stats.size > MAX_FILE_BYTES) {
        return null;
    }
    return { relPath, language, sizeBytes: stats.size, mtimeMs: Math.floor(stats.mtimeMs) };
}

/** Non-Git sources. A missing or unreadable directory lists as empty. */
async function walk(root: string, prefix: string): Promise<string[]> {
    const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => []);
    const found: string[] = [];
    for (const entry of entries) {
        const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
            found.push(...await walk(root, relPath));
        } else if (entry.isFile()) {
            found.push(relPath);
        }
    }
    return found;
}

export async function readOptional(path: string): Promise<string> {
    return readFile(path, 'utf8').catch(() => '');
}
