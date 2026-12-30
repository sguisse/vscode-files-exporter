import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface PgInstallation {
    readonly binDir: string;
    readonly version: string;
}

export async function execute(file: string, args: readonly string[]): Promise<{ stdout: string; stderr: string }> {
    const result = await execFileAsync(file, [...args], { encoding: 'utf8' });
    return { stdout: result.stdout, stderr: result.stderr };
}

export function isErrorCode(error: unknown, code: string | number): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

async function isExecutable(path: string): Promise<boolean> {
    try {
        await access(path, constants.X_OK);
        return true;
    } catch (error) {
        if (isErrorCode(error, 'ENOENT') || isErrorCode(error, 'EACCES')) {
            return false;
        }
        throw error;
    }
}

async function isFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile();
    } catch (error) {
        if (isErrorCode(error, 'ENOENT')) {
            return false;
        }
        throw error;
    }
}

function autoDetectedBinDirs(): string[] {
    const known = [
        '/opt/homebrew/opt/postgresql@19/bin',
        '/usr/local/opt/postgresql@19/bin',
        '/Library/PostgreSQL/19/bin',
        '/usr/lib/postgresql/19/bin',
        '/usr/pgsql-19/bin'
    ];
    const fromPath = (process.env.PATH ?? '').split(delimiter)
        .filter((directory) => directory.length > 0)
        .map((directory) => resolve(directory));
    return [...new Set([...known, ...fromPath])];
}

/** PostgreSQL 19 with pgvector in `binDir`. A configured directory that is not one is an error. */
async function validate(binDir: string, configured: boolean): Promise<PgInstallation | null> {
    const config = join(binDir, 'pg_config');
    if (!(await isExecutable(config))) {
        if (configured) {
            throw new Error(`Configured pgBinDir has no executable pg_config: ${binDir}`);
        }
        return null;
    }
    const version = (await execute(config, ['--version'])).stdout.trim();
    if (!/^PostgreSQL 19(?:\.|\s|$)/.test(version)) {
        if (configured) {
            throw new Error(`Configured pgBinDir must be PostgreSQL 19; found ${version}`);
        }
        return null;
    }
    const sharedDir = (await execute(config, ['--sharedir'])).stdout.trim();
    const vectorControl = join(sharedDir, 'extension', 'vector.control');
    if (!(await isFile(vectorControl))) {
        throw new Error(`PostgreSQL 19 pgvector control file not found: ${vectorControl}`);
    }
    return { binDir, version };
}

export async function resolvePgInstallation(pgBinDir?: string): Promise<PgInstallation> {
    for (const binDir of pgBinDir ? [resolve(pgBinDir)] : autoDetectedBinDirs()) {
        const pg = await validate(binDir, Boolean(pgBinDir));
        if (pg) {
            return pg;
        }
    }
    throw new Error('PostgreSQL 19 with pgvector was not found. Configure filesExporter.rag.pgBinDir.');
}
