import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join, sep } from 'node:path';
import type { AnalyzerName } from '../../../interfaces/rag/rag.interface.ts';

const TIMEOUT_MS = 10 * 60 * 1000;
const STDERR_TAIL = 500;

export interface Indexer {
    readonly name: AnalyzerName;
    /** Source languages it resolves; it runs when the source has one of them. */
    readonly languages: readonly string[];
    /** Writes what the indexer needs into the staging copy and returns its arguments. */
    prepare(copy: string): Promise<string[]>;
}

/** Without a root `tsconfig.json`, plain JavaScript and JSX would be left out. */
async function prepareTypescript(copy: string): Promise<string[]> {
    await writeFile(join(copy, 'tsconfig.json'), JSON.stringify({
        compilerOptions: { allowJs: true, jsx: 'preserve', target: 'esnext', moduleResolution: 'node' }
    }), { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') {
            throw error;
        }
    });
    return ['index'];
}

/** An empty environment file stops the indexer from running `pip` to list installed packages. */
async function preparePython(copy: string): Promise<string[]> {
    const environment = join(copy, '.vfe-environment.json');
    await writeFile(environment, '[]');
    return ['index', '.', '--project-name=source', '--project-version=0', `--environment=${environment}`];
}

export const INDEXERS: readonly Indexer[] = [
    { name: 'scip-typescript', languages: ['typescript', 'tsx', 'javascript'], prepare: prepareTypescript },
    { name: 'scip-python', languages: ['python'], prepare: preparePython },
    { name: 'scip-java', languages: ['java'], prepare: () => Promise.resolve(['index']) }
];

async function isProgram(path: string): Promise<boolean> {
    const executable = await access(path, constants.X_OK).then(() => true, () => false);
    return executable && (await stat(path)).isFile();
}

/**
 * The configured path, else the first match on `PATH`. A program inside an indexed source is refused, so
 * that a repository cannot bring its own.
 */
export async function resolveTool(name: string, configured: string | undefined, roots: readonly string[]): Promise<string> {
    const candidates = configured
        ? [configured]
        : (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map((folder) => join(folder, name));
    for (const candidate of candidates) {
        const real = await realpath(candidate).catch(() => null);
        if (!real || !(await isProgram(real))) {
            continue;
        }
        if (roots.some((root) => real.startsWith(root + sep))) {
            throw new Error(`${name} is inside an indexed source, so it is not run.`);
        }
        return real;
    }
    throw new Error(`${name} is not installed. Install it, or set its path in the filesExporter.rag settings.`);
}

/** Runs the tool in its own process group, so that Stop and the time limit also end what it started. */
export function runTool(tool: string, args: readonly string[], cwd: string): Promise<void> {
    // A script runs with this Node: VS Code started from the Dock may not have `node` on PATH
    const [command, ...rest] = /\.[cm]?js$/.test(tool) ? [process.execPath, tool, ...args] : [tool, ...args];
    return new Promise((resolve, reject) => {
        const child = spawn(command, rest, { cwd, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
        const killGroup = (): void => {
            try {
                process.kill(-(child.pid ?? 0), 'SIGKILL');
            } catch {
                // Already gone
            }
        };
        const stopped = (): void => {
            killGroup();
            process.kill(process.pid, 'SIGTERM');
        };
        process.once('SIGTERM', stopped);
        const timer = setTimeout(killGroup, TIMEOUT_MS);
        let errors = '';
        child.stderr.on('data', (chunk: Buffer) => {
            errors = `${errors}${chunk.toString('utf8')}`.slice(-STDERR_TAIL);
        });
        const done = (failure?: string): void => {
            clearTimeout(timer);
            process.removeListener('SIGTERM', stopped);
            if (failure) {
                reject(new Error(failure));
            } else {
                resolve();
            }
        };
        child.once('error', (error) => done(error.message));
        child.once('close', (code) => done(code === 0 ? undefined : `exited with ${code ?? 'a signal'}. ${errors.trim()}`));
    });
}
