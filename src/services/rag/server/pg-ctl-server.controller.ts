import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, appendFile, chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { IRagServerController, RagServerStatus } from '../../../interfaces/rag/rag-server-controller.interface';

const execFileAsync = promisify(execFile);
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
}

interface PgInstallation {
    readonly binDir: string;
    readonly version: string;
}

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
        await this.execute(join(pg.binDir, 'pg_ctl'), [
            '-D', this.options.dataDir, '-l', this.options.logFile, '-w', 'start'
        ]);
    }

    public async stop(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.execute(join(pg.binDir, 'pg_ctl'), [
            '-D', this.options.dataDir, '-m', 'fast', '-w', 'stop'
        ]);
    }

    public async restart(): Promise<void> {
        const pg = await this.assertDedicatedCluster();
        await this.prepareSocketDir();
        await this.execute(join(pg.binDir, 'pg_ctl'), [
            '-D', this.options.dataDir, '-m', 'fast', '-l', this.options.logFile, '-w', 'restart'
        ]);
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
            pid: running ? await this.readPid() : null,
            pgVersion: pg.version,
            pgvectorAvailable: true,
            dataDirBytes,
            activeDatabaseCount: ready ? await this.queryDatabaseCount(pg.binDir) : 0
        };
    }

    public async createDatabase(databaseName: string): Promise<void> {
        this.assertName(databaseName, DATABASE_PATTERN, 'database');
        const pg = await this.assertDedicatedCluster();
        await this.execute(join(pg.binDir, 'createdb'), ['-h', this.options.socketDir, databaseName]);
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
            '-h', this.options.socketDir, '-d', databaseName,
            '-v', 'ON_ERROR_STOP=1', '-c', sql
        ]);
    }

    private async resolvePgInstallation(): Promise<PgInstallation> {
        if (this.options.pgBinDir) {
            return this.validatePgInstallation(resolve(this.options.pgBinDir), true);
        }
        for (const binDir of this.getAutoDetectedBinDirs()) {
            const pg = await this.validatePgInstallation(binDir, false);
            if (pg) {
                return pg;
            }
        }
        throw new Error('PostgreSQL 19 with pgvector was not found. Configure filesExporter.rag.pgBinDir.');
    }

    private getAutoDetectedBinDirs(): string[] {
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

    private validatePgInstallation(binDir: string, configured: true): Promise<PgInstallation>;
    private validatePgInstallation(binDir: string, configured: false): Promise<PgInstallation | null>;
    private async validatePgInstallation(binDir: string, configured: boolean): Promise<PgInstallation | null> {
        const config = join(binDir, 'pg_config');
        if (!(await this.isExecutable(config))) {
            if (configured) {
                throw new Error(`Configured pgBinDir has no executable pg_config: ${binDir}`);
            }
            return null;
        }
        const version = (await this.execute(config, ['--version'])).stdout.trim();
        if (!/^PostgreSQL 19(?:\.|\s|$)/.test(version)) {
            if (configured) {
                throw new Error(`Configured pgBinDir must be PostgreSQL 19; found ${version}`);
            }
            return null;
        }
        const sharedDir = (await this.execute(config, ['--sharedir'])).stdout.trim();
        const vectorControl = join(sharedDir, 'extension', 'vector.control');
        if (!(await this.isFile(vectorControl))) {
            throw new Error(`PostgreSQL 19 pgvector control file not found: ${vectorControl}`);
        }
        return { binDir, version };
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
        const result = await execFileAsync(file, [...args], { encoding: 'utf8' });
        return { stdout: result.stdout, stderr: result.stderr };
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
            await this.execute(join(binDir, 'pg_isready'), ['-h', this.options.socketDir]);
            return true;
        } catch (error) {
            if (this.isErrorCode(error, 1) || this.isErrorCode(error, 2)) {
                return false;
            }
            throw error;
        }
    }

    private async readPid(): Promise<number | null> {
        const value = Number((await readFile(join(this.options.dataDir, 'postmaster.pid'), 'utf8')).split('\n')[0]);
        return Number.isSafeInteger(value) && value > 0 ? value : null;
    }

    private async queryDatabaseCount(binDir: string): Promise<number> {
        const result = await this.execute(join(binDir, 'psql'), [
            '-h', this.options.socketDir, '-d', 'postgres', '-Atqc',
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

    private async isExecutable(path: string): Promise<boolean> {
        try {
            await access(path, constants.X_OK);
            return true;
        } catch (error) {
            if (this.isErrorCode(error, 'ENOENT') || this.isErrorCode(error, 'EACCES')) {
                return false;
            }
            throw error;
        }
    }

    private async isFile(path: string): Promise<boolean> {
        try {
            return (await stat(path)).isFile();
        } catch (error) {
            if (this.isErrorCode(error, 'ENOENT')) {
                return false;
            }
            throw error;
        }
    }

    private assertName(name: string, pattern: RegExp, kind: string): void {
        if (!pattern.test(name)) {
            throw new Error(`Invalid RAG ${kind} name: ${name}`);
        }
    }

    private isErrorCode(error: unknown, code: string | number): boolean {
        return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
    }
}
