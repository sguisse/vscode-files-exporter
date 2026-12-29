import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { PgCtlServerController } from './server/pg-ctl-server.controller.ts';

const execFileAsync = promisify(execFile);

export async function findPgBinDir(): Promise<string> {
    const known = [
        '/opt/homebrew/opt/postgresql@19/bin',
        '/usr/local/opt/postgresql@19/bin',
        '/Library/PostgreSQL/19/bin',
        '/usr/lib/postgresql/19/bin',
        '/usr/pgsql-19/bin',
        '/usr/local/pgsql/bin'
    ];
    const override = process.env.PG19_BIN_DIR ? [process.env.PG19_BIN_DIR] : [];
    const pathEntries = (process.env.PATH ?? '').split(delimiter)
        .filter(Boolean).map((directory) => resolve(directory));
    for (const candidate of [...override, ...known, ...pathEntries]) {
        try {
            await access(join(candidate, 'initdb'));
            const { stdout } = await execFileAsync(join(candidate, 'pg_config'), ['--version'], { encoding: 'utf8' });
            if (/^PostgreSQL 19(?:\.|\s|$)/.test(stdout.trim())) {
                return candidate;
            }
        } catch {
            continue;
        }
    }
    throw new Error('Tests require PostgreSQL 19 with initdb; set PG19_BIN_DIR to its bin directory.');
}

export interface TestCluster {
    readonly root: string;
    readonly socketDir: string;
    readonly controller: PgCtlServerController;
    destroy(): Promise<void>;
}

/** Disposable Unix-socket-only cluster in a short temp directory. Only this cluster is ever stopped. */
export async function startTestCluster(): Promise<TestCluster> {
    const root = await mkdtemp(join(tmpdir(), 'vfe-t-'));
    const socketDir = join(root, 's');
    const controller = new PgCtlServerController({
        dataDir: join(root, 'd'),
        socketDir,
        logFile: join(root, 'pg.log'),
        pgBinDir: process.env.PG19_BIN_DIR
    });
    await controller.initialize();
    await controller.start();
    return {
        root,
        socketDir,
        controller,
        destroy: async (): Promise<void> => {
            if ((await controller.status()).running) {
                await controller.stop();
            }
            await rm(root, { recursive: true, force: true });
        }
    };
}
