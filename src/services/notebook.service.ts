import * as fs from 'fs';
import * as path from 'path';
import type { chromium as PlaywrightChromium } from 'playwright-core';
import { findNotebookChromeSession, terminateNotebookChromeSession, type NotebookChromeSession } from './notebook-chrome-session.service';
// Webpack bundles this ES module; TypeScript's CommonJS emit cannot `import` it, so type it explicitly.
const core = require('./notebook-core.mjs') as typeof import('./notebook-core.mjs', { with: { 'resolution-mode': 'import' } });

declare const __non_webpack_require__: NodeRequire;

export interface NotebookSyncResult {
    notebookId: string;
    notebookUrl: string;
    sourcePath: string;
    removedFiles: string[];
    addedFiles: string[];
    reportPath: string;
}

export interface AutonomousSyncConfig {
    notebookId: string;
    sourceDir: string;
    filenameRoot: string;
    ext: string;
    outputDir: string;
    headless?: boolean;
}

export interface NotebookSyncEvent {
    type: 'plan' | 'removed' | 'uploaded';
    remove?: string[];
    upload?: string[];
    name?: string;
}

export const AUTONOMOUS_BUNDLE_NAME = 'notebook_autonomous_sync.zip';

type Logger = (message: string) => void;

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(data: Buffer): number {
    let crc = 0xffffffff;
    for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP writer (stored, no compression) so the bundle needs no extra dependency. */
function buildZip(entries: { name: string; data: Buffer; unixMode: number }[]): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8');
        const crc = crc32(entry.data);
        const size = entry.data.length;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0x21, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(size, 18);
        local.writeUInt32LE(size, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(0x031e, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(size, 20);
        central.writeUInt32LE(size, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(entry.unixMode * 65536, 38);
        central.writeUInt32LE(offset, 42);

        locals.push(local, name, entry.data);
        centrals.push(central, name);
        offset += local.length + name.length + size;
    }
    const centralDir = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDir.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralDir, end]);
}

function shellQuote(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Gemini Notebook sync for the extension. The browser logic lives in notebook-core.mjs and is shared
 * with the standalone CLI (notebook-sync.mjs), which is packaged in notebook_autonomous_sync.zip.
 */
export class NotebookService {
    private busy = false;
    private controller?: AbortController;

    constructor(
        private readonly getProfileDir: () => string,
        private readonly getBaseUrl: () => string,
        private readonly log: Logger = () => {},
        private readonly getServicesDir: () => string = () => __dirname,
        private readonly beforeBrowserLaunch?: () => Promise<void>
    ) {}

    public getNotebookUrl(notebookId: string): string {
        return core.getNotebookUrl(notebookId, this.getBaseUrl());
    }

    public getConfiguredBaseUrl(): string {
        return this.getBaseUrl();
    }

    public findChromeSession(): Promise<NotebookChromeSession | undefined> {
        return findNotebookChromeSession(this.getProfileDir());
    }

    public terminateChromeSession(session: NotebookChromeSession): Promise<boolean> {
        if (path.resolve(this.getProfileDir()) !== session.profile) {
            throw new Error('The configured Notebook profile changed; no process was terminated.');
        }
        return terminateNotebookChromeSession(session);
    }

    /** Read-only: names of notebook sources matching `<filenameRoot>_*.<ext>` that a sync would delete. */
    public async listSourcesToDelete(
        notebookId: string,
        filenameRoots: string | string[],
        ext = 'txt',
        sourcePath?: string,
        headless = false
    ): Promise<string[]> {
        return this.runExclusive(() => {
            this.controller = new AbortController();
            return core.listSourcesToDelete({
                chromium: this.loadChromium(),
                profileDir: this.getProfileDir(),
                notebookId,
                baseUrl: this.getBaseUrl(),
                filenameRoots,
                ext,
                sourcePath,
                headless,
                signal: this.controller.signal,
                log: this.log,
            });
        });
    }

    /** Read-only: local files (sorted absolute paths) that a sync would upload. */
    public listFilesToPush(sourcePath: string, ext = 'txt', filenameRoot?: string): string[] {
        return core.listFilesToPush(sourcePath, ext, filenameRoot);
    }

    /** Deletes the matching notebook sources, uploads the files and writes the YAML report. */
    public async replaceSources(
        notebookId: string,
        sourcePath: string,
        ext = 'txt',
        filenameRoot?: string,
        onEvent?: (event: NotebookSyncEvent) => void,
        headless = false
    ): Promise<NotebookSyncResult> {
        return this.runExclusive(() => {
            this.controller = new AbortController();
            return core.runNotebookSync({
                chromium: this.loadChromium(),
                profileDir: this.getProfileDir(),
                notebookId,
                baseUrl: this.getBaseUrl(),
                sourcePath,
                ext,
                filenameRoot,
                headless,
                log: this.log,
                onEvent,
                signal: this.controller.signal,
            });
        });
    }

    /** Stops the active browser session; an interrupted sync may leave partial changes. */
    public abort(): void {
        this.controller?.abort();
    }

    /**
     * Writes notebook_autonomous_sync.zip: a shell launcher with the current Notebook settings,
     * the shared sync core and CLI (copied from src/services), and a package.json for playwright-core.
     */
    public async createAutonomousBundle(config: AutonomousSyncConfig): Promise<string> {
        const notebookId = config.notebookId.trim();
        this.getNotebookUrl(notebookId);
        const servicesDir = this.getServicesDir();
        const extensionRoot = path.resolve(servicesDir, '..', '..');
        const [cli, shared] = await Promise.all([
            fs.promises.readFile(path.join(servicesDir, 'notebook-sync.mjs')),
            fs.promises.readFile(path.join(servicesDir, 'notebook-core.mjs')),
        ]);
        const playwrightPkg = JSON.parse(await fs.promises.readFile(path.join(extensionRoot, 'node_modules', 'playwright-core', 'package.json'), 'utf8'));

        const packageJson = JSON.stringify({
            name: 'notebook-autonomous-sync',
            private: true,
            dependencies: { 'playwright-core': `^${playwrightPkg.version}` },
        }, null, 2) + '\n';

        const script = [
            '#!/bin/sh',
            '# Generated by Files Exporter: Notebook Auto Sync (autonomous). Re-generate from the extension to refresh settings.',
            'set -eu',
            '',
            `NOTEBOOK_ID=${shellQuote(notebookId)}`,
            `NOTEBOOK_BASE_URL=${shellQuote(this.getBaseUrl())}`,
            `SOURCE_DIR=${shellQuote(path.resolve(config.sourceDir))}`,
            `FILENAME_ROOT=${shellQuote(config.filenameRoot.trim())}`,
            `EXT=${shellQuote(config.ext.replace(/^\./, '').toLowerCase())}`,
            `PROFILE_DIR=${shellQuote(this.getProfileDir())}`,
            `HEADLESS=${config.headless ? '"--headless"' : '""'}`,
            '',
            'cd "$(dirname "$0")"',
            'command -v node >/dev/null 2>&1 || { echo "Error: Node.js 20+ is required (https://nodejs.org)." >&2; exit 1; }',
            'if [ ! -d node_modules/playwright-core ]; then',
            '    npm install --no-audit --no-fund --omit=dev',
            'fi',
            '',
            'DRY_RUN=""',
            'for arg in "$@"; do',
            '    case "$arg" in',
            '        --simulate|--dry-run) DRY_RUN="--dry-run" ;;',
            '        *) echo "Usage: $0 [--simulate]" >&2; exit 2 ;;',
            '    esac',
            'done',
            '',
            'exec node notebook-sync.mjs \\',
            '    --notebook "$NOTEBOOK_ID" \\',
            '    --base-url "$NOTEBOOK_BASE_URL" \\',
            '    --source "$SOURCE_DIR" \\',
            '    --filename-root "$FILENAME_ROOT" \\',
            '    --ext "$EXT" \\',
            '    --profile-dir "$PROFILE_DIR" \\',
            '    $HEADLESS \\',
            '    $DRY_RUN',
            '',
        ].join('\n');

        const zip = buildZip([
            { name: 'notebook_autonomous_sync.sh', data: Buffer.from(script, 'utf8'), unixMode: 0o100755 },
            { name: 'notebook-sync.mjs', data: cli, unixMode: 0o100644 },
            { name: 'notebook-core.mjs', data: shared, unixMode: 0o100644 },
            { name: 'package.json', data: Buffer.from(packageJson, 'utf8'), unixMode: 0o100644 },
        ]);

        await fs.promises.mkdir(config.outputDir, { recursive: true });
        const zipPath = path.join(config.outputDir, AUTONOMOUS_BUNDLE_NAME);
        await fs.promises.writeFile(zipPath, zip);
        return zipPath;
    }

    private async runExclusive<T>(task: () => Promise<T>): Promise<T> {
        if (this.busy) {
            throw new Error('Another Notebook operation is already running.');
        }
        this.busy = true;
        try {
            if (this.beforeBrowserLaunch) {
                await this.beforeBrowserLaunch();
            }
            return await task();
        } finally {
            this.busy = false;
            this.controller = undefined;
        }
    }

    private loadChromium(): typeof PlaywrightChromium {
        try {
            // Bypasses webpack bundling so playwright-core loads from node_modules at runtime (it reads its own package.json).
            return (__non_webpack_require__('playwright-core') as typeof import('playwright-core')).chromium;
        } catch (err: any) {
            throw new Error(`Playwright is unavailable (requires VS Code with Node 20+): ${err.message}`);
        }
    }
}
