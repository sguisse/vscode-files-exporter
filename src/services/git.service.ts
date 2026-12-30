import { exec, execFile } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

export interface GitDiffResult {
    success: boolean;
    files: string[];
    message: string;
}

export class GitService {
    public getIdentity(wsPath: string): Promise<{ name: string; email: string }> {
        const getValue = (key: string): Promise<string> => new Promise((resolve, reject) => {
            execFile('git', ['config', '--get', key], { cwd: wsPath, timeout: 5000 }, (err, stdout) => {
                if (err) {
                    if (err.code === 1) resolve('');
                    else reject(err);
                    return;
                }
                resolve(stdout.trim());
            });
        });
        return Promise.all([getValue('user.name'), getValue('user.email')])
            .then(([name, email]) => ({ name, email }));
    }

    /**
     * Parses NUL-delimited `git status --porcelain -z` output, accurately handling
     * spaces in filenames and rename/copy entries (XY new\0old\0).
     */
    private parsePorcelainZ(stdout: string, wsPath: string): string[] {
        const tokens = stdout.split('\0');
        const resolved: string[] = [];
        let i = 0;
        while (i < tokens.length) {
            const token = tokens[i];
            if (!token) {
                i += 1;
                continue;
            }
            const statusXY = token.substring(0, 2);
            const relPath = token.substring(3);
            if (relPath) {
                const fullPath = path.isAbsolute(relPath) ? relPath : path.join(wsPath, relPath);
                if (fs.existsSync(fullPath)) {
                    resolved.push(fullPath);
                }
            }
            if (statusXY.includes('R') || statusXY.includes('C')) {
                i += 2;
            } else {
                i += 1;
            }
        }
        return Array.from(new Set(resolved));
    }

    /**
     * Gets all local modified files (staged, unstaged, or untracked) compared to HEAD.
     */
    public getLocalModifiedFilesFromLastCommit(wsPath: string): Promise<GitDiffResult> {
        return new Promise((resolve) => {
            if (!wsPath) {
                resolve({ success: false, files: [], message: '[Git Status Error]: No open workspace folder.' });
                return;
            }

            execFile('git', ['status', '--porcelain', '-z'], { cwd: wsPath }, (err, stdout) => {
                if (err) {
                    resolve({ success: false, files: [], message: `[Git Status Error]: ${err.message}` });
                    return;
                }

                if (!stdout) {
                    resolve({ success: true, files: [], message: 'No local modifications detected since last commit.' });
                    return;
                }

                resolve({
                    success: true,
                    files: this.parsePorcelainZ(stdout, wsPath),
                    message: ''
                });
            });
        });
    }

    /**
     * Checks whether any of the specified target paths have uncommitted or untracked changes in Git.
     */
    public getDirtyFilesForTargets(wsPath: string, targetPaths: string[]): Promise<string[]> {
        return new Promise((resolve) => {
            if (!wsPath || !targetPaths || targetPaths.length === 0) {
                resolve([]);
                return;
            }
            const relPaths = targetPaths
                .filter(p => fs.existsSync(p))
                .map(p => path.relative(wsPath, p))
                .filter(rel => rel && !rel.startsWith('..') && !path.isAbsolute(rel));

            if (relPaths.length === 0) {
                resolve([]);
                return;
            }

            execFile('git', ['status', '--porcelain', '-z', '--', ...relPaths], { cwd: wsPath }, (err, stdout) => {
                if (err || !stdout) {
                    resolve([]);
                    return;
                }
                resolve(this.parsePorcelainZ(stdout, wsPath));
            });
        });
    }

    /**
     * Gets all local modified files compared to the remote branch.
     * Includes all unpushed commits AND current modified files (staged or unstaged).
     */
    public getLocalModifiedFilesFromRemoteBranch(wsPath: string): Promise<GitDiffResult> {
        return new Promise((resolve) => {
            if (!wsPath) {
                resolve({ success: false, files: [], message: '[Git Diff Error]: No open workspace folder.' });
                return;
            }

            exec('git fetch', { cwd: wsPath }, () => {
                const diffCommand = 'git diff $(git merge-base HEAD @{upstream}) --name-only';

                exec(diffCommand, { cwd: wsPath }, (err, stdout) => {
                    if (err) {
                        exec('git diff origin/HEAD --name-only', { cwd: wsPath }, (fallbackErr, fallbackStdout) => {
                            if (!fallbackErr && fallbackStdout) {
                                resolve({ success: true, files: this.parseOutput(fallbackStdout, wsPath), message: '' });
                            } else {
                                resolve({ success: false, files: [], message: '[Git Diff Warning]: No upstream tracking configuration found for the active branch.' });
                            }
                        });
                    } else {
                        if (stdout) {
                            resolve({ success: true, files: this.parseOutput(stdout, wsPath), message: '' });
                        } else {
                            resolve({ success: true, files: [], message: 'Up-to-date. No changes detected between local and remote origin.' });
                        }
                    }
                });
            });
        });
    }

    private parseOutput(stdout: string, wsPath: string): string[] {
        return stdout.split('\n')
            .map(l => l.trim())
            .filter(l => l)
            .map(line => path.isAbsolute(line) ? line : path.join(wsPath, line))
            .filter(p => fs.existsSync(p));
    }
}