import { appendFile, chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { SYNC_SESSION_PREFIX } from '../sync-presence.util.ts';
import { drainSyncWorkers } from '../worker.util.ts';
import { execute, isErrorCode, resolvePgInstallation, type PgInstallation } from './pg-installation.util.ts';
import { allowPasswordLogin, PASSWORD_FILE, readDataLine, setPassword } from './tcp-login.util.ts';
import type { IRagServerController, RagServerStatus } from '../../../interfaces/rag/rag-server-controller.interface';

const DATABASE_PATTERN = /^rag_[a-z0-9_]{1,59}$/;
const SCHEMA_PATTERN = /^src_[a-z0-9_]{1,59}$/;
const MARKER_NAME = '.vfe-rag-dedicated.json';
const INITDB_ARGS = [
    '--auth-local=peer',
    '--auth-host=reject',
    '--encoding=UTF8',
    '--locale-provider=builtin',
    '--builtin-locale=C.UTF-8',
    '--locale=C'
];

export interface PgCtlServerOptions {
    readonly dataDir: string;
    readonly socketDir: string;
    readonly logFile: string;
    readonly pgBinDir?: string;
    /** Also listen on 127.0.0.1 with a password, for database tools. The socket file is named after it. */
    readonly tcpPort?: number;
}

export interface TcpLogin {
    readonly port: number;
    readonly user: string;
    readonly password: string;
}

/** Lines of `postmaster.pid`, which PostgreSQL writes while it runs. */
const PID_LINE = { pid: 0, port: 3, listenAddress: 5 } as const;

export class PgCtlServerController implements IRagServerController {
    private readonly options: PgCtlServerOptions;

    public constructor(options: PgCtlServerOptions) {
        this.options = {
            ...options,
            dataDir: resolve(options.dataDir),
            socketDir: resolve(options.socketDir),
            logFile: resolve(options.logFile)
        };
    }

    public async initialize(): Promise<void> {
        const pg = await this.resolvePgInstallation();
        await this.assertInitializable();
        await mkdir(this.options.dataDir, { recursive: true, mode: 0o700 });
        await mkdir(this.options.socketDir, { recursive: true, mode: 0o700 });
        await chmod(this.options.socketDir, 0o700);
        await this.execute(join(pg.binDir, 'initdb'), [
            '-D', this.options.dataDir, ...INITDB_ARGS
        ]);
        await appendFile(join(this.options.dataDir, 'postgresql.conf'), [
            "listen_addresses = ''",
            `unix_socket_directories = '${this.options.socketDir}'`,
            'unix_socket_permissions = 0700',
            ''
        ].join('\n'));
        await writeFile(join(this.options.dataDir, MARKER_NAME), JSON.stringify({
            pgVersion: pg.version,
            dataDir: this.options.dataDir
        }), { flag: 'wx', mode: 0o600 });
    }

    public async start(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.prepareSocketDir();
        await this.launch(pg, ['start']);
    }

    public async stop(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.waitForSyncs(pg.binDir);
        await this.execute(join(pg.binDir, 'pg_ctl'), [
            '-D', this.options.dataDir, '-m', 'fast', '-w', 'stop'
        ]);
    }

    public async restart(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.prepareSocketDir();
        await this.waitForSyncs(pg.binDir);
        await this.launch(pg, ['-m', 'fast', 'restart']);
    }

    /** The port of the running instance, or the one the next start will use. */
    public async port(): Promise<number> {
        return Number(await this.pidFileLine(PID_LINE.port)) || this.options.tcpPort || 5432;
    }

    /** How a database tool connects over TCP. Null unless the instance is listening on 127.0.0.1. */
    public async tcpLogin(): Promise<TcpLogin | null> {
        if (await this.pidFileLine(PID_LINE.listenAddress) !== '127.0.0.1') {
            return null;
        }
        const password = await readDataLine(this.options.dataDir, PASSWORD_FILE);
        return password ? { port: await this.port(), user: userInfo().username, password } : null;
    }

    public async reload(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.execute(join(pg.binDir, 'pg_ctl'), ['-D', this.options.dataDir, 'reload']);
    }

    public async status(): Promise<RagServerStatus> {
        const pg = await this.resolvePgInstallation();
        const [running, ready, dataDirBytes] = await Promise.all([
            this.isRunning(pg.binDir),
            this.isReady(pg.binDir),
            this.pathSize(this.options.dataDir)
        ]);
        return {
            running,
            ready,
            pid: running ? Number(await this.pidFileLine(PID_LINE.pid)) || null : null,
            pgVersion: pg.version,
            pgvectorAvailable: true,
            dataDirBytes,
            activeDatabaseCount: ready ? await this.queryDatabaseCount(pg.binDir) : 0
        };
    }

    public async createDatabase(databaseName: string): Promise<void> {
        this.assertName(databaseName, DATABASE_PATTERN, 'database');
        const pg = await this.assertDedicatedCluster();
        await this.execute(join(pg.binDir, 'createdb'), [...await this.socketArgs(), databaseName]);
    }

    /** Irreversible. Only a `rag_` database that holds a RAG catalog, and only when its full name was typed. */
    public async dropDatabase(databaseName: string, typedName: string): Promise<void> {
        this.assertName(databaseName, DATABASE_PATTERN, 'database');
        if (typedName !== databaseName) {
            throw new Error(`The typed name does not match ${databaseName}. Nothing was dropped.`);
        }
        const pg = await this.assertDedicatedCluster();
        const catalog = await this.execute(join(pg.binDir, 'psql'), [
            ...await this.socketArgs(), '-d', databaseName, '-Atqc',
            "SELECT to_regclass('rag_catalog.sources') IS NOT NULL"
        ]);
        if (catalog.stdout.trim() !== 't') {
            throw new Error(`${databaseName} has no RAG catalog. Nothing was dropped.`);
        }
        await this.waitForSyncs(pg.binDir);
        // --force disconnects idle MCP readers, which would otherwise block the drop
        await this.execute(join(pg.binDir, 'dropdb'), [...await this.socketArgs(), '--force', databaseName]);
    }

    public async createSourceSchema(databaseName: string, schemaName: string): Promise<void> {
        await this.runSchemaCommand(databaseName, schemaName, `CREATE SCHEMA ${schemaName}`);
    }

    public async removeSourceSchema(databaseName: string, schemaName: string): Promise<void> {
        await this.runSchemaCommand(databaseName, schemaName, `DROP SCHEMA ${schemaName} CASCADE`);
    }

    private async runSchemaCommand(databaseName: string, schemaName: string, sql: string): Promise<void> {
        this.assertName(databaseName, DATABASE_PATTERN, 'database');
        this.assertName(schemaName, SCHEMA_PATTERN, 'schema');
        const pg = await this.assertDedicatedCluster();
        await this.execute(join(pg.binDir, 'psql'), [
            ...await this.socketArgs(), '-d', databaseName,
            '-v', 'ON_ERROR_STOP=1', '-c', sql
        ]);
    }

    private async socketArgs(): Promise<string[]> {
        return ['-h', this.options.socketDir, '-p', String(await this.port())];
    }

    private async launch(pg: PgInstallation, action: readonly string[]): Promise<void> {
        const { dataDir, logFile, tcpPort } = this.options;
        const tcp = tcpPort ? ['-o', `-p ${tcpPort} -c listen_addresses=127.0.0.1`] : [];
        if (tcpPort) {
            await allowPasswordLogin(dataDir);
        }
        await this.execute(join(pg.binDir, 'pg_ctl'), ['-D', dataDir, '-l', logFile, ...tcp, '-w', ...action])
            .catch((error: unknown) => {
                throw tcpPort
                    ? new Error(`PostgreSQL did not start. Is port ${tcpPort} already in use? See ${logFile}.`, { cause: error })
                    : error;
            });
        if (tcpPort) {
            await setPassword(dataDir, join(pg.binDir, 'psql'), await this.socketArgs());
        }
    }

    /** Waits for syncs of this process, then for any other: other windows, agents, or an earlier session. */
    private async waitForSyncs(binDir: string): Promise<void> {
        await drainSyncWorkers();
        while (await this.isReady(binDir)) {
            const syncs = await this.execute(join(binDir, 'psql'), [
                ...await this.socketArgs(), '-d', 'postgres', '-Atqc',
                `SELECT count(*) FROM pg_stat_activity WHERE application_name LIKE '${SYNC_SESSION_PREFIX}%'`
            ]);
            if (Number(syncs.stdout.trim()) === 0) {
                return;
            }
            await new Promise((done) => setTimeout(done, 250));
        }
    }

    private async pidFileLine(line: number): Promise<string> {
        return readDataLine(this.options.dataDir, 'postmaster.pid', line);
    }

    private resolvePgInstallation(): Promise<PgInstallation> {
        return resolvePgInstallation(this.options.pgBinDir);
    }

    private async assertInitializable(): Promise<void> {
        try {
            const entries = await readdir(this.options.dataDir);
            if (entries.length > 0) {
                await this.assertDedicatedCluster();
                throw new Error(`PostgreSQL data directory is already initialized: ${this.options.dataDir}`);
            }
        } catch (error) {
            if (this.isErrorCode(error, 'ENOENT')) {
                return;
            }
            throw error;
        }
    }

    private async assertDedicatedCluster(): Promise<PgInstallation> {
        const pg = await this.resolvePgInstallation();
        const markerData = JSON.parse(await readFile(
            join(this.options.dataDir, MARKER_NAME), 'utf8'
        )) as { dataDir?: string };
        if (markerData.dataDir !== this.options.dataDir) {
            throw new Error(`Dedicated PostgreSQL marker does not match data directory: ${this.options.dataDir}`);
        }
        return pg;
    }

    /** The socket directory may be gone by now (a cleaned temp folder): recreate it, private. */
    private async prepareSocketDir(): Promise<void> {
        if (Buffer.byteLength(this.options.socketDir) >= 90) {
            throw new Error('PostgreSQL Unix socket directory must be shorter than 90 bytes.');
        }
        await mkdir(this.options.socketDir, { recursive: true, mode: 0o700 });
    }

    private async execute(file: string, args: readonly string[]): Promise<{ stdout: string; stderr: string }> {
        return execute(file, args);
    }

    private isErrorCode(error: unknown, code: string | number): boolean {
        return isErrorCode(error, code);
    }

    private async isRunning(binDir: string): Promise<boolean> {
        try {
            await this.execute(join(binDir, 'pg_ctl'), ['-D', this.options.dataDir, 'status']);
            return true;
        } catch (error) {
            // 3: not running; 4: no accessible data directory, e.g. before initialize
            if (this.isErrorCode(error, 3) || this.isErrorCode(error, 4)) {
                return false;
            }
            throw error;
        }
    }

    private async isReady(binDir: string): Promise<boolean> {
        try {
            await this.execute(join(binDir, 'pg_isready'), await this.socketArgs());
            return true;
        } catch (error) {
            if (this.isErrorCode(error, 1) || this.isErrorCode(error, 2)) {
                return false;
            }
            throw error;
        }
    }

    private async queryDatabaseCount(binDir: string): Promise<number> {
        const result = await this.execute(join(binDir, 'psql'), [
            ...await this.socketArgs(), '-d', 'postgres', '-Atqc',
            'SELECT count(*) FROM pg_database WHERE datallowconn'
        ]);
        return Number(result.stdout.trim());
    }

    private async pathSize(path: string): Promise<number> {
        try {
            const details = await stat(path);
            if (!details.isDirectory()) {
                return details.size;
            }
            const sizes = await Promise.all((await readdir(path))
                .map((child) => this.pathSize(join(path, child))));
            return sizes.reduce((total, size) => total + size, 0);
        } catch (error) {
            if (this.isErrorCode(error, 'ENOENT')) {
                return 0;
            }
            throw error;
        }
    }

    private assertName(name: string, pattern: RegExp, kind: string): void {
        if (!pattern.test(name)) {
            throw new Error(`Invalid RAG ${kind} name: ${name}`);
        }
    }
}
