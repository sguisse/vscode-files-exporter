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
     * MANDATORY GUARDRAIL: When workspaceRoot is supplied, removal is strictly blocked
     * if dirPath is outside the current workspace or if no ".git" directory is present.
     */
    public async clearDirectory(dirPath: string, workspaceRoot?: string): Promise<void> {
        let targetDir = dirPath;
        if (workspaceRoot) {
            const validation = PathResolverService.validateSafeRemoval(dirPath, workspaceRoot);
            if (!validation.allowed) {
                throw new Error(validation.reason || 'Removal blocked by workspace/.git safety guardrail.');
            }
            targetDir = validation.resolvedTargetPath || dirPath;
        }

        if (!fs.existsSync(targetDir)) return;
        const files = await fsPromises.readdir(targetDir);
        for (const file of files) {
            const entryPath = path.join(targetDir, file);
            if (workspaceRoot && !PathResolverService.isPathInsideWorkspace(entryPath, workspaceRoot)) {
                continue;
            }
            await fsPromises.rm(entryPath, { recursive: true, force: true });
        }
    }

    public getInvalidPaths(paths: string[], workspaceRoot: string): string[] {
        const invalidPaths: string[] = [];
        for (const rawPath of paths) {
            const resolvedInfo = PathResolverService.resolvePath(rawPath, workspaceRoot);
            if (!resolvedInfo.rawPath) continue;
            if (!fs.existsSync(resolvedInfo.resolvedPath)) {
                invalidPaths.push(rawPath);
            }
        }
        return invalidPaths;
    }
}