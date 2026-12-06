import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface ResolvedPathInfo {
    rawPath: string;
    resolvedPath: string;
    isAbsoluteInput: boolean;
    isInsideWorkspace: boolean;
    isExternal: boolean;
}

export interface RemovalValidationResult {
    allowed: boolean;
    reason?: string;
    resolvedTargetPath?: string;
}

/**
 * Centralized path resolution and safety guardrail service shared across
 * export and import operations.
 */
export class PathResolverService {
    private static safeRealpath(targetPath: string): string {
        try {
            return fs.realpathSync(targetPath);
        } catch {
            return path.resolve(targetPath);
        }
    }

    /**
     * Returns true if candidatePath represents the bare OS user home root
     * or filesystem root ('/' or 'C:\'), which must never be treated as a
     * valid workspace root for destructive file removal.
     */
    public static isUnsafeWorkspaceBoundary(workspaceRoot: string): boolean {
        const trimmed = String(workspaceRoot || '').trim();
        if (!trimmed) {
            return true;
        }

        const resolvedWs = PathResolverService.safeRealpath(trimmed);
        const parsed = path.parse(resolvedWs);
        if (resolvedWs === parsed.root) {
            return true;
        }

        const homeDir = os.homedir();
        if (homeDir) {
            const resolvedHome = PathResolverService.safeRealpath(homeDir);
            if (process.platform === 'win32') {
                if (resolvedWs.toLowerCase() === resolvedHome.toLowerCase()) {
                    return true;
                }
            } else if (resolvedWs === resolvedHome) {
                return true;
            }
        }

        return false;
    }

    /**
     * Normalizes a raw user-entered path against the current workspace root:
     * - "./some/path" or "some/other/path" -> resolved relative to workspaceRoot (internal)
     * - "/absolute/path" or "~/..." -> resolved independently; external UNLESS inside workspaceRoot
     */
    public static resolvePath(rawPath: string, workspaceRoot: string): ResolvedPathInfo {
        const cleaned = String(rawPath || '').replace(/^['"]|['"]$/g, '').trim();
        const hasValidWorkspace = Boolean(workspaceRoot && workspaceRoot.trim());
        const normalizedWorkspace = hasValidWorkspace ? path.resolve(workspaceRoot) : '';

        if (!cleaned) {
            return {
                rawPath: cleaned,
                resolvedPath: normalizedWorkspace,
                isAbsoluteInput: false,
                isInsideWorkspace: hasValidWorkspace,
                isExternal: !hasValidWorkspace
            };
        }

        let expanded = cleaned;
        if (expanded === '~') {
            expanded = os.homedir();
        } else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
            expanded = path.join(os.homedir(), expanded.slice(2));
        }

        const isAbsoluteInput = path.isAbsolute(expanded);
        if (!isAbsoluteInput && !hasValidWorkspace) {
            return {
                rawPath: cleaned,
                resolvedPath: path.resolve(os.homedir(), expanded),
                isAbsoluteInput: false,
                isInsideWorkspace: false,
                isExternal: true
            };
        }

        const resolvedPath = isAbsoluteInput
            ? path.resolve(expanded)
            : path.resolve(normalizedWorkspace, expanded);

        const isInsideWorkspace = hasValidWorkspace
            ? PathResolverService.isPathInsideWorkspace(resolvedPath, normalizedWorkspace)
            : false;

        return {
            rawPath: cleaned,
            resolvedPath,
            isAbsoluteInput,
            isInsideWorkspace,
            isExternal: !isInsideWorkspace
        };
    }

    /**
     * Returns true if targetPath is equal to or strictly inside workspaceRoot.
     */
    public static isPathInsideWorkspace(targetPath: string, workspaceRoot: string): boolean {
        if (!targetPath || !workspaceRoot || !workspaceRoot.trim()) {
            return false;
        }
        const resolvedTarget = path.resolve(targetPath);
        const resolvedWorkspace = path.resolve(workspaceRoot);
        const rel = path.relative(resolvedWorkspace, resolvedTarget);
        return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    }

    /**
     * Returns true if a ".git" directory (or git worktree/submodule .git file)
     * exists at the root of the current workspace.
     */
    public static hasGitDirectory(workspaceRoot: string): boolean {
        if (!workspaceRoot || !workspaceRoot.trim()) {
            return false;
        }
        const gitPath = path.join(path.resolve(workspaceRoot), '.git');
        return fs.existsSync(gitPath);
    }

    /**
     * MANDATORY GUARDRAIL:
     * Removal of files or folders is ONLY permitted:
     * 1. When an explicit, non-root, non-homedir workspace folder is open
     * 2. Strictly inside the current workspace (never in external paths)
     * 3. When a ".git" directory/file is present, unless explicitly confirmed by the caller
     */
    public static validateSafeRemoval(targetPath: string, workspaceRoot?: string, allowNonGitWorkspace = false): RemovalValidationResult {
        const rawWs = String(workspaceRoot || '').trim();
        if (!rawWs) {
            return {
                allowed: false,
                reason: 'Removal blocked: no open workspace folder detected in VS Code. Destructive removal is strictly forbidden without an active workspace.'
            };
        }

        if (PathResolverService.isUnsafeWorkspaceBoundary(rawWs)) {
            return {
                allowed: false,
                resolvedTargetPath: targetPath ? path.resolve(targetPath) : undefined,
                reason: `Removal blocked: "${path.resolve(rawWs)}" is the OS home or filesystem root directory and cannot be used as a mutable workspace boundary.`
            };
        }

        if (!targetPath || !String(targetPath).trim()) {
            return {
                allowed: false,
                reason: 'Removal blocked: target path is empty.'
            };
        }

        const normalizedWorkspace = path.resolve(rawWs);
        const info = PathResolverService.resolvePath(targetPath, normalizedWorkspace);

        const realWorkspace = PathResolverService.safeRealpath(normalizedWorkspace);
        const realTarget = PathResolverService.safeRealpath(info.resolvedPath);
        if (info.isExternal || !info.isInsideWorkspace ||
            (fs.existsSync(info.resolvedPath) && !PathResolverService.isPathInsideWorkspace(realTarget, realWorkspace))) {
            return {
                allowed: false,
                resolvedTargetPath: info.resolvedPath,
                reason: `Removal blocked: "${info.resolvedPath}" is outside the current workspace ("${normalizedWorkspace}"). Deleting files in external paths is strictly forbidden.`
            };
        }

        if (!allowNonGitWorkspace && !PathResolverService.hasGitDirectory(normalizedWorkspace)) {
            return {
                allowed: false,
                resolvedTargetPath: info.resolvedPath,
                reason: `Removal blocked: no ".git" directory found in the current workspace ("${normalizedWorkspace}"). Removal is only allowed in Git-versioned workspaces.`
            };
        }

        return {
            allowed: true,
            resolvedTargetPath: info.resolvedPath
        };
    }
}