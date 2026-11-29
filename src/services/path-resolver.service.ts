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
    /**
     * Normalizes a raw user-entered path against the current workspace root:
     * - "./some/path" or "some/other/path" -> resolved relative to workspaceRoot (internal)
     * - "/absolute/path" or "~/..." -> resolved independently; external UNLESS inside workspaceRoot
     */
    public static resolvePath(rawPath: string, workspaceRoot: string): ResolvedPathInfo {
        const cleaned = String(rawPath || '').replace(/^['"]|['"]$/g, '').trim();
        const normalizedWorkspace = path.resolve(workspaceRoot);

        if (!cleaned) {
            return {
                rawPath: cleaned,
                resolvedPath: normalizedWorkspace,
                isAbsoluteInput: false,
                isInsideWorkspace: true,
                isExternal: false
            };
        }

        let expanded = cleaned;
        if (expanded === '~') {
            expanded = os.homedir();
        } else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
            expanded = path.join(os.homedir(), expanded.slice(2));
        }

        const isAbsoluteInput = path.isAbsolute(expanded);
        const resolvedPath = isAbsoluteInput
            ? path.resolve(expanded)
            : path.resolve(normalizedWorkspace, expanded);

        const isInsideWorkspace = PathResolverService.isPathInsideWorkspace(resolvedPath, normalizedWorkspace);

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
        if (!targetPath || !workspaceRoot) {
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
        if (!workspaceRoot) {
            return false;
        }
        const gitPath = path.join(path.resolve(workspaceRoot), '.git');
        return fs.existsSync(gitPath);
    }

    /**
     * MANDATORY GUARDRAIL:
     * Removal of files or folders is ONLY permitted:
     * 1. Inside the current workspace (never in external paths)
     * 2. When a ".git" directory is present in the current workspace
     */
    public static validateSafeRemoval(targetPath: string, workspaceRoot: string): RemovalValidationResult {
        const normalizedWorkspace = path.resolve(workspaceRoot);
        const info = PathResolverService.resolvePath(targetPath, normalizedWorkspace);

        if (info.isExternal || !info.isInsideWorkspace) {
            return {
                allowed: false,
                resolvedTargetPath: info.resolvedPath,
                reason: `Removal blocked: "${info.resolvedPath}" is outside the current workspace ("${normalizedWorkspace}"). Deleting files in external paths is strictly forbidden.`
            };
        }

        if (!PathResolverService.hasGitDirectory(normalizedWorkspace)) {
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