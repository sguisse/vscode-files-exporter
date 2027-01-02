import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { PathResolverService } from './path-resolver.service';

export class FileSystemService {
    public exists(fsPath: string): boolean {
        return fs.existsSync(fsPath);
    }

    public isDirectory(fsPath: string): boolean {
        try {
            return fs.statSync(fsPath).isDirectory();
        } catch {
            return false;
        }
    }

    /**
     * Clears all contents inside dirPath.
     * MANDATORY GUARDRAIL: workspaceRoot is required; removal is strictly blocked
     * if workspaceRoot is missing/unsafe, if dirPath is outside the current workspace,
     * or if no ".git" directory is present without explicit confirmation.
     */
    public async clearDirectory(dirPath: string, workspaceRoot?: string, allowNonGitWorkspace = false): Promise<void> {
        const validation = PathResolverService.validateSafeRemoval(dirPath, workspaceRoot, allowNonGitWorkspace);
        if (!validation.allowed) {
            throw new Error(validation.reason || 'Removal blocked by workspace/.git safety guardrail.');
        }

        const normalizedWorkspace = path.resolve(workspaceRoot!);
        const targetDir = validation.resolvedTargetPath || path.resolve(dirPath);

        if (!fs.existsSync(targetDir)) {
            return;
        }

        const files = await fsPromises.readdir(targetDir);
        for (const file of files) {
            const entryPath = path.join(targetDir, file);
            if (!PathResolverService.isPathInsideWorkspace(entryPath, normalizedWorkspace)) {
                continue;
            }
            await fsPromises.rm(entryPath, { recursive: true, force: true });
        }
    }

    public async clearConfirmedExternalExport(
        dirPath: string,
        confirmedRealPath: string,
        confirmedStat: fs.Stats,
        workspaceRoot: string
    ): Promise<void> {
        const workspaceValidation = PathResolverService.validateSafeRemoval(workspaceRoot, workspaceRoot, true);
        if (!workspaceValidation.allowed) {
            throw new Error(workspaceValidation.reason || 'Removal blocked: invalid workspace.');
        }
        const info = PathResolverService.resolvePath(dirPath, workspaceRoot);
        const stat = await fsPromises.lstat(info.resolvedPath);
        const realPath = await fsPromises.realpath(info.resolvedPath);
        if (!info.isExternal || !/^\d{3,}_[^\\/:*?"<>|\x00-\x1f]+$/.test(path.basename(info.resolvedPath)) ||
            !stat.isDirectory() || stat.dev !== confirmedStat.dev || stat.ino !== confirmedStat.ino ||
            realPath !== confirmedRealPath) {
            throw new Error('Override blocked: the confirmed export folder has changed.');
        }
        const entries = await fsPromises.readdir(realPath);
        for (const entry of entries) {
            await fsPromises.rm(path.join(realPath, entry), { recursive: true, force: true });
        }
    }

    public countPathsByType(paths: string[], workspaceRoot: string): { folders: number; files: number } {
        let folders = 0;
        let files = 0;
        const seen = new Set<string>();
        for (const rawPath of paths) {
            const cleaned = String(rawPath || '').replace(/^['"]|['"]$/g, '').trim();
            if (!cleaned) {
                continue;
            }
            if (!workspaceRoot && !path.isAbsolute(cleaned) && !cleaned.startsWith('~')) {
                continue;
            }
            const resolvedInfo = PathResolverService.resolvePath(rawPath, workspaceRoot);
            if (!resolvedInfo.rawPath) {
                continue;
            }
            const canonical = path.resolve(resolvedInfo.resolvedPath);
            if (seen.has(canonical)) {
                continue;
            }
            try {
                const stat = fs.statSync(canonical);
                seen.add(canonical);
                if (stat.isDirectory()) {
                    folders++;
                } else if (stat.isFile()) {
                    files++;
                }
            } catch {
                // Skip non-existent or unreadable paths
            }
        }
        return { folders, files };
    }

    public getInvalidPaths(paths: string[], workspaceRoot: string): string[] {
        const invalidPaths: string[] = [];
        for (const rawPath of paths) {
            const cleaned = String(rawPath || '').replace(/^['"]|['"]$/g, '').trim();
            if (!cleaned) {
                continue;
            }
            if (!workspaceRoot && !path.isAbsolute(cleaned) && !cleaned.startsWith('~')) {
                invalidPaths.push(rawPath);
                continue;
            }
            const resolvedInfo = PathResolverService.resolvePath(rawPath, workspaceRoot);
            if (!resolvedInfo.rawPath) {
                continue;
            }
            if (!fs.existsSync(resolvedInfo.resolvedPath)) {
                invalidPaths.push(rawPath);
            }
        }
        return invalidPaths;
    }
}