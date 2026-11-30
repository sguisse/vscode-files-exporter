import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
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

    test('blocks removal when workspaceRoot is empty or undefined (no open workspace)', () => {
        const target = path.join(workspaceDir, '.exported-files');
        const resEmpty = PathResolverService.validateSafeRemoval(target, '');
        const resUndef = PathResolverService.validateSafeRemoval(target, undefined);
        assert.strictEqual(resEmpty.allowed, false);
        assert.strictEqual(resUndef.allowed, false);
        assert.ok(resEmpty.reason?.includes('no open workspace'));
    });

    test('blocks removal when workspaceRoot is bare os.homedir() or filesystem root', () => {
        const homeDir = os.homedir();
        const homeTarget = path.join(homeDir, '.exported-files');
        const resHome = PathResolverService.validateSafeRemoval(homeTarget, homeDir);
        assert.strictEqual(resHome.allowed, false);
        assert.ok(resHome.reason?.includes('OS home or filesystem root'));

        const rootDir = path.parse(homeDir).root;
        const resRoot = PathResolverService.validateSafeRemoval(path.join(rootDir, 'tmp'), rootDir);
        assert.strictEqual(resRoot.allowed, false);
    });

    test('FileSystemService.clearDirectory rejects external directory and missing workspaceRoot', async () => {
        fs.mkdirSync(path.join(workspaceDir, '.git'), { recursive: true });
        const extFile = path.join(externalDir, 'keep.txt');
        fs.writeFileSync(extFile, 'safe', 'utf8');

        const fsService = new FileSystemService();
        await assert.rejects(
            () => fsService.clearDirectory(externalDir, workspaceDir),
            /outside the current workspace/
        );
        await assert.rejects(
            () => fsService.clearDirectory(externalDir, undefined),
            /no open workspace/
        );
        assert.strictEqual(fs.existsSync(extFile), true);
    });

    test('registers every command declared in package.json contributes.commands', async () => {
        const repoRoot = path.resolve(__dirname, '..', '..');
        const pkgPath = path.join(repoRoot, 'package.json');
        const pkgRaw = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const declaredCommands: string[] = (pkgRaw.contributes?.commands || []).map((c: { command: string }) => c.command);
        assert.ok(declaredCommands.length >= 7, 'Expected at least 7 contributed commands in package.json');

        // Static registration verification in extension-commands.ts
        const commandsTsPath = path.join(repoRoot, 'src', 'commands', 'extension-commands.ts');
        const commandsTs = fs.readFileSync(commandsTsPath, 'utf8');
        for (const cmd of declaredCommands) {
            assert.ok(
                commandsTs.includes(`'${cmd}'`) || commandsTs.includes(`"${cmd}"`),
                `Command "${cmd}" declared in package.json must be registered in src/commands/extension-commands.ts`
            );
        }

        // Runtime VS Code Extension Host verification when activated
        const ext = vscode.extensions.getExtension('sguisse.files-exporter');
        if (ext) {
            if (!ext.isActive) {
                await ext.activate();
            }
            const activeCommands = await vscode.commands.getCommands(true);
            for (const cmd of declaredCommands) {
                assert.ok(
                    activeCommands.includes(cmd),
                    `Command "${cmd}" was not found in active VS Code commands registry`
                );
            }
        }
    });
});