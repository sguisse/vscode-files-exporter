import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import {
    AiChatPatchApplyResult,
    AiChatValidatorExecutionResult,
    AiChatValidatorRule
} from '../../interfaces/ai-chat.interface';
import { extractAffectedFilesFromPatch } from './ai-chat-response-parser.util';
import { PathResolverService } from '../path-resolver.service';

const GIT_PATCH_SCRIPT = 'update-from-git-patch.sh';
const GIT_PATCH_FILE = 'git-generated.patch';

interface SpawnExecResult {
    code: number;
    stdout: string;
    stderr: string;
    notFound?: boolean;
}

interface PatchSnapshotManifest {
    createdAt: string;
    workspaceRoot: string;
    existingFiles: string[];
    newFiles: string[];
}

export class AiChatPatchService {
    private lastSnapshotDir?: string;

    public getLastSnapshotDir(): string | undefined {
        return this.lastSnapshotDir;
    }

    private runProcess(
        command: string,
        args: string[],
        cwd: string,
        options: { stdin?: string; timeoutMs?: number; env?: Record<string, string> } = {}
    ): Promise<SpawnExecResult> {
        return new Promise((resolve) => {
            let stdout = '';
            let stderr = '';
            let settled = false;
            const child = spawn(command, args, {
                cwd,
                shell: false,
                ...(options.env ? { env: { ...process.env, ...options.env } } : {})
            });

            const timer = options.timeoutMs
                ? setTimeout(() => {
                    if (!settled) {
                        settled = true;
                        child.kill('SIGTERM');
                        resolve({ code: 124, stdout, stderr: `${stderr}\nProcess timed out after ${options.timeoutMs}ms`.trim() });
                    }
                }, options.timeoutMs)
                : undefined;

            child.stdout.on('data', (chunk: Buffer) => {
                stdout += chunk.toString('utf8');
            });
            child.stderr.on('data', (chunk: Buffer) => {
                stderr += chunk.toString('utf8');
            });
            child.on('error', (err: NodeJS.ErrnoException) => {
                if (timer) clearTimeout(timer);
                if (!settled) {
                    settled = true;
                    resolve({
                        code: -1,
                        stdout,
                        stderr: err.message,
                        notFound: err.code === 'ENOENT'
                    });
                }
            });
            child.on('close', (code) => {
                if (timer) clearTimeout(timer);
                if (!settled) {
                    settled = true;
                    resolve({ code: code ?? 1, stdout, stderr });
                }
            });

            if (options.stdin !== undefined) {
                child.stdin.write(options.stdin, 'utf8');
                child.stdin.end();
            }
        });
    }

    private assertGitWorkspace(workspaceRoot: string): void {
        if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
            throw new Error('No open VS Code workspace folder detected.');
        }
        const gitPath = path.join(workspaceRoot, '.git');
        if (!fs.existsSync(gitPath)) {
            throw new Error('Current workspace is not a Git repository (.git not found). Patch operations are blocked for safety.');
        }
    }

    private ensureSafeRelativePaths(workspaceRoot: string, relPaths: string[]): string[] {
        const rootResolved = path.resolve(workspaceRoot);
        const safe: string[] = [];
        for (const rel of relPaths) {
            const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
            const full = path.resolve(rootResolved, normalized);
            if (full !== rootResolved && !full.startsWith(`${rootResolved}${path.sep}`)) {
                throw new Error(`Patch target escapes workspace boundary: ${rel}`);
            }
            safe.push(normalized);
        }
        return safe;
    }

    private async createRecoverySnapshot(workspaceRoot: string, affectedFiles: string[]): Promise<string> {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const snapshotDir = path.join(workspaceRoot, '.file-exporter', 'recovery-snapshots', `ai-chat-patch-${stamp}`);
        const filesDir = path.join(snapshotDir, 'files');
        await fs.promises.mkdir(filesDir, { recursive: true });

        const existingFiles: string[] = [];
        const newFiles: string[] = [];

        for (const rel of affectedFiles) {
            const abs = path.join(workspaceRoot, rel);
            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                const dest = path.join(filesDir, rel);
                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                await fs.promises.copyFile(abs, dest);
                existingFiles.push(rel);
            } else {
                newFiles.push(rel);
            }
        }

        const manifest: PatchSnapshotManifest = {
            createdAt: new Date().toISOString(),
            workspaceRoot,
            existingFiles,
            newFiles
        };
        await fs.promises.writeFile(
            path.join(snapshotDir, 'manifest.json'),
            JSON.stringify(manifest, null, 2),
            'utf8'
        );
        this.lastSnapshotDir = snapshotDir;
        return snapshotDir;
    }

    public async revertLastPatch(workspaceRoot: string): Promise<{ restoredCount: number; removedNewCount: number; restoredFiles: string[]; snapshotDir: string }> {
        this.assertGitWorkspace(workspaceRoot);
        const snapshotDir = this.lastSnapshotDir;
        if (!snapshotDir || !fs.existsSync(path.join(snapshotDir, 'manifest.json'))) {
            throw new Error('No AI Chat patch snapshot is available to revert.');
        }

        const manifest = JSON.parse(
            await fs.promises.readFile(path.join(snapshotDir, 'manifest.json'), 'utf8')
        ) as PatchSnapshotManifest;
        if (path.resolve(manifest.workspaceRoot) !== path.resolve(workspaceRoot)) {
            throw new Error('The patch snapshot belongs to a different workspace.');
        }

        let restoredCount = 0;
        let removedNewCount = 0;
        const restoredFiles: string[] = [];

        for (const rel of manifest.existingFiles) {
            const src = path.join(snapshotDir, 'files', rel);
            const dest = path.join(workspaceRoot, rel);
            if (fs.existsSync(src)) {
                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                await fs.promises.copyFile(src, dest);
                restoredCount++;
                restoredFiles.push(rel);
            }
        }

        for (const rel of manifest.newFiles) {
            const target = path.join(workspaceRoot, rel);
            const check = PathResolverService.validateSafeRemoval(target, workspaceRoot);
            if (check.allowed && fs.existsSync(target) && fs.statSync(target).isFile()) {
                await fs.promises.unlink(target);
                removedNewCount++;
            }
        }

        return { restoredCount, removedNewCount, restoredFiles, snapshotDir };
    }

    public async previewDiff(patchText: string, workspaceRoot: string): Promise<string[]> {
        this.assertGitWorkspace(workspaceRoot);
        const cleanPatch = String(patchText || '').trim();
        if (!cleanPatch) {
            throw new Error('Patch content is empty.');
        }
        const affectedFiles = this.ensureSafeRelativePaths(workspaceRoot, extractAffectedFilesFromPatch(cleanPatch));
        if (affectedFiles.length === 0) {
            throw new Error('No target files detected in patch.');
        }

        const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vfe-patch-preview-'));
        for (const rel of affectedFiles) {
            const abs = path.join(workspaceRoot, rel);
            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                const dest = path.join(tmpDir, rel);
                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                await fs.promises.copyFile(abs, dest);
            }
        }

        const applyRes = await this.gitApply(tmpDir, cleanPatch);
        if (applyRes.code !== 0) {
            throw new Error(`Preview dry-run failed:\n${applyRes.stderr || applyRes.stdout}`);
        }

        for (const rel of affectedFiles) {
            const origPath = path.join(workspaceRoot, rel);
            const patchedPath = path.join(tmpDir, rel);
            const emptyLeft = path.join(tmpDir, '__empty_before__');
            const emptyRight = path.join(tmpDir, '__empty_after__');
            if (!fs.existsSync(origPath) && !fs.existsSync(emptyLeft)) {
                await fs.promises.writeFile(emptyLeft, '', 'utf8');
            }
            if (!fs.existsSync(patchedPath) && !fs.existsSync(emptyRight)) {
                await fs.promises.writeFile(emptyRight, '', 'utf8');
            }
            const leftUri = vscode.Uri.file(fs.existsSync(origPath) ? origPath : emptyLeft);
            const rightUri = vscode.Uri.file(fs.existsSync(patchedPath) ? patchedPath : emptyRight);
            await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, `AI Patch Preview: ${rel}`);
        }

        return affectedFiles;
    }

    public async runValidators(
        workspaceRoot: string,
        affectedFiles: string[],
        rules: AiChatValidatorRule[],
        onLog?: (line: string) => void
    ): Promise<AiChatValidatorExecutionResult[]> {
        const results: AiChatValidatorExecutionResult[] = [];
        const existingChanged = affectedFiles.filter((rel) => fs.existsSync(path.join(workspaceRoot, rel)));

        let packageScripts: Record<string, string> = {};
        const pkgPath = path.join(workspaceRoot, 'package.json');
        if (fs.existsSync(pkgPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
                if (parsed && typeof parsed.scripts === 'object') {
                    packageScripts = parsed.scripts;
                }
            } catch {
                // ignore malformed package.json here; json validator will catch it
            }
        }

        for (const rule of rules) {
            if (!rule.enabled) {
                continue;
            }
            const matchedFiles = existingChanged.filter((rel) => {
                const ext = path.extname(rel).toLowerCase();
                return rule.extensions.length === 0 || rule.extensions.includes(ext);
            });
            if (matchedFiles.length === 0) {
                continue;
            }

            if (rule.detectFiles && rule.detectFiles.length > 0) {
                const hasMarker = rule.detectFiles.some((marker) => fs.existsSync(path.join(workspaceRoot, marker)));
                if (!hasMarker) {
                    continue;
                }
            }
            if (rule.requirePackageScript && !packageScripts[rule.requirePackageScript]) {
                continue;
            }

            const expandedArgs: string[] = [];
            for (const arg of rule.args) {
                if (arg === '${changedFiles}') {
                    expandedArgs.push(...matchedFiles);
                } else {
                    expandedArgs.push(arg);
                }
            }

            const commandDisplay = `${rule.command} ${expandedArgs.join(' ')}`.trim();
            onLog?.(`🔎 Running validator [${rule.label}]: ${commandDisplay}`);
            const startedAt = Date.now();
            const execRes = await this.runProcess(rule.command, expandedArgs, workspaceRoot, {
                timeoutMs: rule.timeoutMs || 120000
            });
            const durationMs = Date.now() - startedAt;
            const combinedOutput = [execRes.stdout, execRes.stderr].filter(Boolean).join('\n').trim();

            if (execRes.notFound && rule.optionalTool) {
                results.push({
                    id: rule.id,
                    label: rule.label,
                    status: 'skipped',
                    commandDisplay,
                    exitCode: 0,
                    durationMs,
                    output: combinedOutput,
                    reason: `Optional tool "${rule.command}" not installed.`
                });
                continue;
            }

            results.push({
                id: rule.id,
                label: rule.label,
                status: execRes.code === 0 ? 'passed' : 'failed',
                commandDisplay,
                exitCode: execRes.code,
                durationMs,
                output: combinedOutput
            });
        }

        return results;
    }

    public async runValidationScript(workspaceRoot: string, scriptPath: string): Promise<AiChatValidatorExecutionResult> {
        const absolutePath = path.resolve(workspaceRoot, scriptPath);
        const startedAt = Date.now();
        const result = await this.runProcess('bash', [absolutePath], workspaceRoot, { timeoutMs: 300000 });
        return {
            id: `script:${scriptPath}`,
            label: path.basename(scriptPath),
            status: result.code === 0 ? 'passed' : 'failed',
            commandDisplay: `bash ${scriptPath}`,
            exitCode: result.code,
            durationMs: Date.now() - startedAt,
            output: [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
        };
    }

    /** `git apply`, retried without the end-of-file anchor git adds to a hunk that has no trailing context. */
    private async gitApply(cwd: string, patch: string): Promise<SpawnExecResult & { relaxed?: boolean }> {
        const run = (extra: string[]) => this.runProcess(
            'git',
            ['apply', '--recount', '--ignore-whitespace', '--verbose', ...extra, '-'],
            cwd,
            { stdin: `${patch}\n`, timeoutMs: 30000 }
        );
        const strict = await run([]);
        // Relaxed mode locates a hunk by its text alone, so every hunk needs at least 3 existing lines.
        const locatable = patch.split(/^@@.*$/m).slice(1).every((hunk) =>
            (hunk.split(/^(?:diff --git |--- a\/)/m)[0].match(/^[ -]/gm)?.length || 0) >= 3);
        if (strict.code === 0 || !locatable) {
            return strict;
        }
        // Without this, relaxed mode would insert an already applied addition a second time.
        if ((await run(['--check', '--reverse', '--unidiff-zero'])).code === 0) {
            return { ...strict, stderr: `This patch is already applied.\n${strict.stderr}` };
        }
        const relaxed = await run(['--unidiff-zero']);
        return relaxed.code === 0 ? { ...relaxed, relaxed: true } : strict;
    }

    private buildErrorContextForChat(title: string, details: string, affectedFiles: string[]): string {
        const trimmed = details.length > 3500 ? `${details.slice(0, 3500)}\n... (truncated)` : details;
        return [
            `${title}`,
            affectedFiles.length > 0 ? `Affected files: ${affectedFiles.join(', ')}` : '',
            '',
            '```text',
            trimmed,
            '```',
            '',
            'Please generate a minimal corrective unified diff (.patch) fixing this error.'
        ].filter(Boolean).join('\n');
    }

    public async applyAndCommit(params: {
        patchText: string;
        commitMessage: string;
        commitAfterValidation: boolean;
        workspaceRoot: string;
        gitPatchToolsDir: string;
        tempPatchPath: string;
        validators: AiChatValidatorRule[];
        onLog?: (line: string) => void;
        onSnapshotCreated?: () => void;
        onApplied?: () => void;
    }): Promise<AiChatPatchApplyResult> {
        this.assertGitWorkspace(params.workspaceRoot);
        const cleanPatch = String(params.patchText || '').trim();
        if (!cleanPatch) {
            throw new Error('Patch content is empty.');
        }
        const commitMsg = String(params.commitMessage || '').trim();
        if (params.commitAfterValidation && !commitMsg) {
            throw new Error('Commit message is required in the footer block before committing.');
        }

        const affectedFiles = this.ensureSafeRelativePaths(
            params.workspaceRoot,
            extractAffectedFilesFromPatch(cleanPatch)
        );

        await fs.promises.mkdir(path.dirname(params.tempPatchPath), { recursive: true });
        await fs.promises.writeFile(params.tempPatchPath, `${cleanPatch}\n`, 'utf8');

        const scriptPath = path.join(params.gitPatchToolsDir, GIT_PATCH_SCRIPT);
        if (!fs.existsSync(scriptPath)) {
            const error = `${scriptPath} not found. Reload the window to restore the git-patch tools.`;
            return {
                applied: false,
                committed: false,
                affectedFiles,
                tempPatchPath: params.tempPatchPath,
                validators: [],
                allValidatorsPassed: false,
                error,
                errorContextForChat: this.buildErrorContextForChat('The git-patch tools are missing:', error, affectedFiles)
            };
        }
        // The script applies git-generated.patch from its own folder, so that copy is overridden first.
        await fs.promises.writeFile(path.join(params.gitPatchToolsDir, GIT_PATCH_FILE), `${cleanPatch}\n`, 'utf8');

        const snapshotPath = await this.createRecoverySnapshot(params.workspaceRoot, affectedFiles);
        params.onSnapshotCreated?.();
        params.onLog?.(`💾 Recovery snapshot created: ${snapshotPath}`);

        params.onLog?.(`🧩 Running ${GIT_PATCH_SCRIPT}...`);
        const applyRes = await this.runProcess('bash', [scriptPath], params.workspaceRoot, {
            timeoutMs: 600000,
            // The script starts with `clear`, which exits non-zero without a TERM and would stop it under `set -e`.
            env: { TERM: 'xterm' }
        });
        if (applyRes.code !== 0) {
            const errText = [applyRes.stderr, applyRes.stdout].filter(Boolean).join('\n').trim();
            return {
                applied: false,
                committed: false,
                affectedFiles,
                snapshotPath,
                tempPatchPath: params.tempPatchPath,
                validators: [],
                allValidatorsPassed: false,
                error: `${GIT_PATCH_SCRIPT} failed:\n${errText}`,
                errorContextForChat: this.buildErrorContextForChat(`\`${GIT_PATCH_SCRIPT}\` failed:`, errText, affectedFiles)
            };
        }

        params.onApplied?.();
        params.onLog?.(`✅ Patch applied to ${affectedFiles.length} file(s). Running validators...`);
        const validators = await this.runValidators(
            params.workspaceRoot,
            affectedFiles,
            params.validators,
            params.onLog
        );
        const failedValidators = validators.filter((v) => v.status === 'failed');
        const allValidatorsPassed = failedValidators.length === 0;

        if (!allValidatorsPassed) {
            const failureDetails = failedValidators
                .map((v) => `[${v.label}] (${v.commandDisplay}) exited ${v.exitCode}:\n${v.output}`)
                .join('\n\n');
            return {
                applied: true,
                committed: false,
                affectedFiles,
                snapshotPath,
                tempPatchPath: params.tempPatchPath,
                validators,
                allValidatorsPassed: false,
                error: 'Validation failed. Changes were kept uncommitted on disk so you can inspect or send errors back to chat.',
                errorContextForChat: this.buildErrorContextForChat(
                    'The patch applied cleanly, but validation failed with the following errors:',
                    failureDetails,
                    affectedFiles
                )
            };
        }

        if (!params.commitAfterValidation) {
            return {
                applied: true,
                committed: false,
                affectedFiles,
                snapshotPath,
                tempPatchPath: params.tempPatchPath,
                validators,
                allValidatorsPassed: true
            };
        }

        const addRes = await this.runProcess(
            'git',
            ['add', '-A', '--', ...affectedFiles],
            params.workspaceRoot,
            { timeoutMs: 30000 }
        );
        if (addRes.code !== 0) {
            return {
                applied: true,
                committed: false,
                affectedFiles,
                snapshotPath,
                tempPatchPath: params.tempPatchPath,
                validators,
                allValidatorsPassed: true,
                error: `git add failed: ${addRes.stderr || addRes.stdout}`
            };
        }

        const commitRes = await this.runProcess(
            'git',
            ['commit', '-F', '-'],
            params.workspaceRoot,
            { stdin: `${commitMsg}\n`, timeoutMs: 30000 }
        );
        if (commitRes.code !== 0) {
            return {
                applied: true,
                committed: false,
                affectedFiles,
                snapshotPath,
                tempPatchPath: params.tempPatchPath,
                validators,
                allValidatorsPassed: true,
                error: `git commit failed: ${commitRes.stderr || commitRes.stdout}`
            };
        }

        const shaRes = await this.runProcess('git', ['rev-parse', '--short', 'HEAD'], params.workspaceRoot, { timeoutMs: 10000 });
        const commitSha = shaRes.code === 0 ? shaRes.stdout.trim() : undefined;
        params.onLog?.(`🎉 Committed successfully${commitSha ? ` (${commitSha})` : ''}.`);

        return {
            applied: true,
            committed: true,
            commitSha,
            affectedFiles,
            snapshotPath,
            tempPatchPath: params.tempPatchPath,
            validators,
            allValidatorsPassed: true
        };
    }
}
