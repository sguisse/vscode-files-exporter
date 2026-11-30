import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { ConfigService } from '../../services/config.service';

export interface BundleFileEntry {
    name: string;
    sourcePath: string;
    executable?: boolean;
}

/**
 * Async controller managing portable standalone Export & Import runner bundles (.zip or folder).
 * Enforces secret-safety by excluding *-anonymization-map.json from portable bundles by default.
 */
export class BundleController {
    constructor(
        private readonly configService: ConfigService,
        private readonly getExporterScriptPath: () => string,
        private readonly getImporterScriptPath: () => string
    ) {}

    private buildPortableRunScript(rawCommand: string, scriptFileName: string, scriptFullPath: string): string {
        const escapedScript = scriptFullPath.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
        let adapted = rawCommand.replace(
            new RegExp(`(['"]?)${escapedScript}\\1`),
            `"\${SCRIPT_DIR}/${scriptFileName}"`
        );

        if (!adapted.includes(`\${SCRIPT_DIR}/${scriptFileName}`)) {
            const escapedFileName = scriptFileName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
            adapted = adapted.replace(
                new RegExp(`(['"]?)[^'"\\s]*${escapedFileName}\\1`),
                `"\${SCRIPT_DIR}/${scriptFileName}"`
            );
        }

        return [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            '',
            'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
            '',
            adapted.trim(),
            ''
        ].join('\n');
    }

    private async collectExportConfigBundleFiles(
        reportPath: string,
        includeAnonymizationMap: boolean
    ): Promise<{ files: BundleFileEntry[]; hasAnonymizationMap: boolean }> {
        const collected = new Map<string, string>();
        let hasAnonymizationMap = false;

        if (!reportPath || !fs.existsSync(reportPath)) {
            return { files: [], hasAnonymizationMap: false };
        }

        const reportDir = path.dirname(path.resolve(reportPath));
        const addFile = async (candidatePath: string): Promise<void> => {
            if (!candidatePath) {
                return;
            }
            let resolved = path.isAbsolute(candidatePath)
                ? candidatePath
                : path.join(reportDir, candidatePath);
            if (!fs.existsSync(resolved)) {
                const fallback = path.join(reportDir, path.basename(candidatePath));
                if (fs.existsSync(fallback)) {
                    resolved = fallback;
                } else {
                    return;
                }
            }

            const baseName = path.basename(resolved);
            if (baseName.endsWith('-anonymization-map.json')) {
                hasAnonymizationMap = true;
                if (!includeAnonymizationMap) {
                    return;
                }
            }

            try {
                const st = await fs.promises.stat(resolved);
                if (st.isFile()) {
                    collected.set(baseName, resolved);
                }
            } catch {
                // Ignore unreadable entries
            }
        };

        await addFile(reportPath);

        try {
            const raw = await fs.promises.readFile(reportPath, 'utf8');
            const parsed = JSON.parse(raw);
            const gen = parsed?.results?.generated_files || {};
            for (const group of ['exports', 'manifests', 'logs', 'reports']) {
                const items = gen[group];
                if (Array.isArray(items)) {
                    for (const fp of items) {
                        await addFile(String(fp));
                    }
                }
            }
            if (parsed?.results?.anonymization_map_path) {
                await addFile(String(parsed.results.anonymization_map_path));
            }
            if (parsed?.results?.ai_context_manifest_path) {
                await addFile(String(parsed.results.ai_context_manifest_path));
            }
        } catch {
            // Keep at least reportPath
        }

        return {
            files: Array.from(collected.entries()).map(([name, sourcePath]) => ({ name, sourcePath })),
            hasAnonymizationMap
        };
    }

    private async createZipArchiveWithPython(zipPath: string, files: BundleFileEntry[]): Promise<void> {
        const pyCode = [
            'import json, sys, zipfile',
            'zip_path = sys.argv[1]',
            'entries = json.loads(sys.argv[2])',
            'with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:',
            '    for item in entries:',
            '        with open(item["sourcePath"], "rb") as f:',
            '            data = f.read()',
            '        info = zipfile.ZipInfo(item["name"])',
            '        info.compress_type = zipfile.ZIP_DEFLATED',
            '        perms = 0o755 if item.get("executable") else 0o644',
            '        info.external_attr = perms << 16',
            '        zf.writestr(info, data)'
        ].join('\n');

        const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
        await new Promise<void>((resolve, reject) => {
            execFile(pythonCmd, ['-c', pyCode, zipPath, JSON.stringify(files)], (err, _stdout, stderr) => {
                if (err) {
                    reject(new Error(stderr?.trim() || err.message));
                } else {
                    resolve();
                }
            });
        });
    }

    public async handleExportStandaloneBundle(message: {
        rawCommand?: string;
        mode?: 'zip' | 'folder';
    }): Promise<void> {
        const rawCommand = (message.rawCommand || '').trim();
        const mode: 'zip' | 'folder' = message.mode === 'folder' ? 'folder' : 'zip';

        if (!rawCommand) {
            vscode.window.showWarningMessage('No export command available yet. Run an export first.');
            return;
        }

        const scriptPath = this.getExporterScriptPath();
        if (!scriptPath || !fs.existsSync(scriptPath)) {
            vscode.window.showErrorMessage(`Python exporter script not found at: ${scriptPath}`);
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath() || os.homedir();
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(wsPath),
            openLabel: mode === 'zip' ? 'Save Bundle ZIP Here' : 'Export Bundle Files Here'
        });

        if (!picked || picked.length === 0) {
            return;
        }

        const targetDir = picked[0].fsPath;
        const scriptFileName = path.basename(scriptPath);
        const shFileName = 'run-export.sh';
        const shContent = this.buildPortableRunScript(rawCommand, scriptFileName, scriptPath);

        try {
            if (mode === 'folder') {
                await fs.promises.mkdir(targetDir, { recursive: true });
                await fs.promises.copyFile(scriptPath, path.join(targetDir, scriptFileName));
                const destShPath = path.join(targetDir, shFileName);
                await fs.promises.writeFile(destShPath, shContent, { encoding: 'utf8', mode: 0o755 });
                try {
                    await fs.promises.chmod(destShPath, 0o755);
                } catch {
                    // Ignore chmod errors on Windows
                }
                vscode.window.showInformationMessage(`✅ Exported standalone scripts (${scriptFileName}, ${shFileName}) to ${targetDir}`);
            } else {
                const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fe-bundle-'));
                const tmpShPath = path.join(tmpDir, shFileName);
                await fs.promises.writeFile(tmpShPath, shContent, 'utf8');

                const now = new Date();
                const pad = (n: number) => n.toString().padStart(2, '0');
                const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
                const zipFilePath = path.join(targetDir, `files-exporter-bundle-${ts}.zip`);

                try {
                    await this.createZipArchiveWithPython(zipFilePath, [
                        { name: scriptFileName, sourcePath: scriptPath, executable: true },
                        { name: shFileName, sourcePath: tmpShPath, executable: true }
                    ]);
                } finally {
                    await fs.promises.rm(tmpDir, { recursive: true, force: true });
                }
                vscode.window.showInformationMessage(`✅ Standalone bundle saved: ${zipFilePath}`);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to create standalone bundle: ${msg}`);
        }
    }

    public async handleExportStandaloneImportBundle(message: {
        rawCommand?: string;
        reportPath?: string;
        mode?: 'zip' | 'folder';
    }): Promise<void> {
        const rawCommand = (message.rawCommand || '').trim();
        const reportPath = (message.reportPath || '').trim();
        const mode: 'zip' | 'folder' = message.mode === 'folder' ? 'folder' : 'zip';

        if (!rawCommand && !reportPath) {
            vscode.window.showWarningMessage('No import configuration selected yet. Select an export report first.');
            return;
        }

        const scriptPath = this.getImporterScriptPath();
        if (!scriptPath || !fs.existsSync(scriptPath)) {
            vscode.window.showErrorMessage(`Python importer script not found at: ${scriptPath}`);
            return;
        }

        // First probe without anonymization map to enforce secret-safety guardrail (T-2.2.2)
        const probe = await this.collectExportConfigBundleFiles(reportPath, false);
        let includeSecrets = false;
        if (probe.hasAnonymizationMap) {
            const choice = await vscode.window.showWarningMessage(
                '🔒 An anonymization map (*-anonymization-map.json) containing plaintext secret mappings was detected. Exclude it from the portable bundle (recommended)?',
                { modal: true },
                'Exclude Map (Recommended)',
                'Include Map Anyway'
            );
            if (!choice) {
                return;
            }
            includeSecrets = choice === 'Include Map Anyway';
        }

        const finalCollection = includeSecrets
            ? await this.collectExportConfigBundleFiles(reportPath, true)
            : probe;
        const configFiles = finalCollection.files;

        const wsPath = this.configService.getWorkspaceRootPath() || os.homedir();
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(wsPath),
            openLabel: mode === 'zip' ? 'Save Complete Import Bundle ZIP Here' : 'Copy Complete Import Bundle Here'
        });

        if (!picked || picked.length === 0) {
            return;
        }

        const targetDir = picked[0].fsPath;
        const scriptFileName = path.basename(scriptPath);
        const shFileName = 'run-import.sh';
        const reportFileName = reportPath ? path.basename(reportPath) : 'export-report.json';

        const rawPy = await fs.promises.readFile(scriptPath, 'utf8');
        const adaptedPyContent = rawPy.replace(
            /^DEFAULT_TARGET_DIR\s*=\s*.*$/m,
            `DEFAULT_TARGET_DIR = ${JSON.stringify(wsPath)}`
        );
        const shContent = [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            '',
            'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
            `TARGET_DIR="\${1:-${wsPath}}"`,
            '',
            `python3 "\${SCRIPT_DIR}/${scriptFileName}" --mode extract --report "\${SCRIPT_DIR}/${reportFileName}" --target-dir "\${TARGET_DIR}"`,
            ''
        ].join('\n');

        try {
            if (mode === 'folder') {
                await fs.promises.mkdir(targetDir, { recursive: true });
                await fs.promises.writeFile(path.join(targetDir, scriptFileName), adaptedPyContent, { encoding: 'utf8', mode: 0o755 });
                await fs.promises.writeFile(path.join(targetDir, shFileName), shContent, { encoding: 'utf8', mode: 0o755 });
                for (const item of configFiles) {
                    await fs.promises.copyFile(item.sourcePath, path.join(targetDir, item.name));
                }
                vscode.window.showInformationMessage(`✅ Copied complete import bundle (${configFiles.length + 2} file(s)) to ${targetDir}`);
            } else {
                const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fi-bundle-'));
                const tmpPyPath = path.join(tmpDir, scriptFileName);
                const tmpShPath = path.join(tmpDir, shFileName);
                await fs.promises.writeFile(tmpPyPath, adaptedPyContent, 'utf8');
                await fs.promises.writeFile(tmpShPath, shContent, 'utf8');

                const now = new Date();
                const pad = (n: number) => n.toString().padStart(2, '0');
                const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
                const zipFilePath = path.join(targetDir, `files-importer-bundle-${ts}.zip`);

                const zipEntries: BundleFileEntry[] = [
                    { name: scriptFileName, sourcePath: tmpPyPath, executable: true },
                    { name: shFileName, sourcePath: tmpShPath, executable: true },
                    ...configFiles.map((item) => ({ name: item.name, sourcePath: item.sourcePath, executable: false }))
                ];

                try {
                    await this.createZipArchiveWithPython(zipFilePath, zipEntries);
                } finally {
                    await fs.promises.rm(tmpDir, { recursive: true, force: true });
                }
                vscode.window.showInformationMessage(`✅ Complete standalone import bundle (${zipEntries.length} file(s)) saved: ${zipFilePath}`);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to create standalone import bundle: ${msg}`);
        }
    }
}