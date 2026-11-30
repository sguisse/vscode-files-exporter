import { spawn, exec, execFileSync, ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { ClipboardService } from './clipboard/clipboard.service';

export interface PythonExecutionResult {
    code: number | null;
    signal: string | null;
    stdout: string;
    stderr: string;
}

export class ProcessRunnerService {
    private clipboardService = new ClipboardService();
    private activeProcesses: Map<string, ChildProcess> = new Map();
    private cachedPythonCommand: { cmd: string; prefixArgs: string[] } | null = null;

    /**
     * Discovers an available Python 3 interpreter across macOS, Linux, and Windows
     * and caches the resolved binary to avoid repeated PATH probes.
     */
    public resolvePythonCommand(): { cmd: string; prefixArgs: string[] } {
        if (this.cachedPythonCommand) {
            return this.cachedPythonCommand;
        }

        const candidates: Array<{ cmd: string; prefixArgs: string[] }> = process.platform === 'win32'
            ? [
                { cmd: 'py', prefixArgs: ['-3'] },
                { cmd: 'python', prefixArgs: [] },
                { cmd: 'python3', prefixArgs: [] }
            ]
            : [
                { cmd: 'python3', prefixArgs: [] },
                { cmd: 'python', prefixArgs: [] }
            ];

        for (const candidate of candidates) {
            try {
                execFileSync(candidate.cmd, [...candidate.prefixArgs, '--version'], {
                    stdio: 'ignore',
                    timeout: 3000
                });
                this.cachedPythonCommand = candidate;
                return candidate;
            } catch {
                // Try next candidate
            }
        }

        this.cachedPythonCommand = process.platform === 'win32'
            ? { cmd: 'python', prefixArgs: [] }
            : { cmd: 'python3', prefixArgs: [] };
        return this.cachedPythonCommand;
    }

    public executePython(
        scriptPath: string,
        args: string[],
        onStdout: (data: string) => void,
        onStderr: (data: string) => void,
        taskId?: string,
        stdinPayload?: string
    ): Promise<PythonExecutionResult> {
        return new Promise((resolve, reject) => {
            if (!existsSync(scriptPath)) {
                return reject(new Error(`Engine script not found at: ${scriptPath}`));
            }

            const { cmd, prefixArgs } = this.resolvePythonCommand();
            const processArgs = [...prefixArgs, scriptPath, ...args];
            const child = spawn(cmd, processArgs);

            const processTrackingKey = taskId || scriptPath;
            this.activeProcesses.set(processTrackingKey, child);

            let fullStdout = '';
            let fullStderr = '';

            child.stdout.on('data', (chunk) => {
                const text = chunk.toString('utf8');
                fullStdout += text;
                onStdout(text);
            });

            child.stderr.on('data', (chunk) => {
                const text = chunk.toString('utf8');
                fullStderr += text;
                onStderr(text);
            });

            // Capture both termination exit code and close signals atomically without masking overrides
            child.on('close', (code, signal) => {
                if (this.activeProcesses.get(processTrackingKey) === child) {
                    this.activeProcesses.delete(processTrackingKey);
                }
                resolve({ code, signal, stdout: fullStdout, stderr: fullStderr });
            });

            child.on('error', (err) => {
                if (this.activeProcesses.get(processTrackingKey) === child) {
                    this.activeProcesses.delete(processTrackingKey);
                }
                reject(err);
            });

            if (stdinPayload !== undefined && child.stdin) {
                child.stdin.on('error', () => {
                    // Handled via close/error lifecycle
                });
                child.stdin.write(stdinPayload, 'utf8');
                child.stdin.end();
            }
        });
    }

    /**
     * Terminates an active Python child process tracked by its unique taskId.
     */
    public killActiveTask(taskId: string): boolean {
        const child = this.activeProcesses.get(taskId);
        if (!child) {
            return false;
        }

        this.activeProcesses.delete(taskId);

        try {
            if (process.platform === 'win32' && child.pid) {
                exec(`taskkill /pid ${child.pid} /T /F`);
            } else {
                const killed = child.kill('SIGKILL');
                if (!killed) {
                    child.kill();
                }
            }
        } catch {
            try {
                child.kill();
            } catch {
                // Process may have already exited
            }
        }

        return true;
    }

    /**
     * Backward-compatible alias for killing an active script by scriptPath or taskId.
     */
    public killActivePythonScript(scriptPathOrTaskId: string): boolean {
        return this.killActiveTask(scriptPathOrTaskId);
    }

    public copyFilesToClipboard(filePaths: string[], timeoutMs: number = 10000): Promise<string> {
        return this.clipboardService.copyFilesToClipboard(filePaths, timeoutMs);
    }
}