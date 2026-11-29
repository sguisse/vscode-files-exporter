import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PathResolverService } from '../services/path-resolver.service';
import { FileSystemService } from '../services/file-system.service';

suite('Files Exporter Guardrail & PathResolver Test Suite', () => {
    let tmpRoot: string;
    let workspaceDir: string;
    let externalDir: string;

    setup(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-ext-test-'));
        workspaceDir = path.join(tmpRoot, 'workspace');
        externalDir = path.join(tmpRoot, 'external');
        fs.mkdirSync(workspaceDir, { recursive: true });
        fs.mkdirSync(externalDir, { recursive: true });
    });

    teardown(() => {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    test('allows removal inside Git-versioned workspace', () => {
        fs.mkdirSync(path.join(workspaceDir, '.git'), { recursive: true });
        const target = path.join(workspaceDir, '.exported-files');
        const res = PathResolverService.validateSafeRemoval(target, workspaceDir);
        assert.strictEqual(res.allowed, true);
    });

    test('blocks removal inside workspace when .git is missing', () => {
        const target = path.join(workspaceDir, '.exported-files');
        const res = PathResolverService.validateSafeRemoval(target, workspaceDir);
        assert.strictEqual(res.allowed, false);
        assert.ok(res.reason?.includes('.git'));
    });

    test('blocks removal for external path even when .git exists', () => {
        fs.mkdirSync(path.join(workspaceDir, '.git'), { recursive: true });
        fs.mkdirSync(path.join(externalDir, '.git'), { recursive: true });
        const res = PathResolverService.validateSafeRemoval(externalDir, workspaceDir);
        assert.strictEqual(res.allowed, false);
        assert.ok(res.reason?.includes('outside the current workspace'));
    });

    test('blocks removal on relative parent traversal outside workspace', () => {
        fs.mkdirSync(path.join(workspaceDir, '.git'), { recursive: true });
        const res = PathResolverService.validateSafeRemoval('../external', workspaceDir);
        assert.strictEqual(res.allowed, false);
    });

    test('FileSystemService.clearDirectory rejects external directory when workspaceRoot is supplied', async () => {
        fs.mkdirSync(path.join(workspaceDir, '.git'), { recursive: true });
        const extFile = path.join(externalDir, 'keep.txt');
        fs.writeFileSync(extFile, 'safe', 'utf8');

        const fsService = new FileSystemService();
        await assert.rejects(
            () => fsService.clearDirectory(externalDir, workspaceDir),
            /outside the current workspace/
        );
        assert.strictEqual(fs.existsSync(extFile), true);
    });
});