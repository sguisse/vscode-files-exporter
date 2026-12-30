import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatNotebookItem,
    AiChatNotebooksDiffSummary,
    AiChatYamlSyncKind
} from '../../interfaces/ai-chat.interface';

export interface PendingYamlSyncMeta {
    detectedModels?: string[];
    detectedLevels?: string[];
    optionCount?: number;
    scrapedNotebooks?: AiChatNotebookItem[];
    notebooksSummary?: AiChatNotebooksDiffSummary;
    sourceUrl?: string;
}

export interface PendingYamlSyncSession {
    kind: AiChatYamlSyncKind;
    fileName: string;
    targetId: string;
    targetName: string;
    filePath: string;
    currentYaml: string;
    proposedYaml: string;
    currentTempPath: string;
    proposedTempPath: string;
    meta?: PendingYamlSyncMeta;
}

export interface OpenYamlSyncSessionParams {
    kind: AiChatYamlSyncKind;
    targetId: string;
    targetName: string;
    filePath: string;
    currentYaml: string;
    proposedYaml: string;
    meta?: PendingYamlSyncMeta;
}

export class AiChatYamlDiffService {
    private activeSession?: PendingYamlSyncSession;

    constructor(private readonly globalStoragePath: string) {}

    public getFileNameForKind(kind: AiChatYamlSyncKind): string {
        return kind === 'notebooks' ? 'notebooks.yaml' : 'models.yaml';
    }

    public getActiveSession(kind?: AiChatYamlSyncKind): PendingYamlSyncSession | undefined {
        if (!this.activeSession) {
            return undefined;
        }
        if (kind && this.activeSession.kind !== kind) {
            return undefined;
        }
        return this.activeSession;
    }

    private getTempDir(): string {
        return path.join(this.globalStoragePath, 'ai-chat-yaml-sync');
    }

    public async openSession(params: OpenYamlSyncSessionParams): Promise<PendingYamlSyncSession> {
        if (this.activeSession) {
            const prev = this.activeSession;
            await this.closeDiffTabs(prev.currentTempPath, prev.proposedTempPath);
            if (prev.kind !== params.kind) {
                await fs.promises.rm(prev.currentTempPath, { force: true }).catch(() => {});
                await fs.promises.rm(prev.proposedTempPath, { force: true }).catch(() => {});
            }
        }

        const fileName = this.getFileNameForKind(params.kind);
        const syncDir = this.getTempDir();
        await fs.promises.mkdir(syncDir, { recursive: true });

        const currentTempPath = path.join(syncDir, `current-${fileName}`);
        const proposedTempPath = path.join(syncDir, `proposed-${fileName}`);
        const currentYaml = String(params.currentYaml || '').replace(/\r\n/g, '\n');
        const proposedYaml = String(params.proposedYaml || '').replace(/\r\n/g, '\n');

        await fs.promises.writeFile(currentTempPath, currentYaml, 'utf8');
        await fs.promises.writeFile(proposedTempPath, proposedYaml, 'utf8');

        this.activeSession = {
            kind: params.kind,
            fileName,
            targetId: params.targetId,
            targetName: params.targetName,
            filePath: params.filePath,
            currentYaml,
            proposedYaml,
            currentTempPath,
            proposedTempPath,
            meta: params.meta
        };

        await this.openDiffEditor(params.kind);
        return this.activeSession;
    }

    public async openDiffEditor(kind?: AiChatYamlSyncKind): Promise<PendingYamlSyncSession | undefined> {
        const session = this.getActiveSession(kind);
        if (!session) {
            return undefined;
        }
        const titlePrefix = session.kind === 'notebooks' ? 'Sync Notebooks' : 'Sync Models';
        await vscode.commands.executeCommand(
            'vscode.diff',
            vscode.Uri.file(session.currentTempPath),
            vscode.Uri.file(session.proposedTempPath),
            `${titlePrefix} (${session.targetName}): Current ↔ Proposed ${session.fileName}`,
            { preview: false, viewColumn: vscode.ViewColumn.Beside }
        );
        return session;
    }

    public async readLiveProposedYaml(kind?: AiChatYamlSyncKind): Promise<string> {
        const session = this.getActiveSession(kind);
        if (!session) {
            throw new Error(`No pending ${kind ? this.getFileNameForKind(kind) : 'YAML'} sync session.`);
        }
        const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === session.proposedTempPath);
        if (openDoc) {
            return openDoc.getText();
        }
        if (fs.existsSync(session.proposedTempPath)) {
            return fs.promises.readFile(session.proposedTempPath, 'utf8');
        }
        return session.proposedYaml;
    }

    private async writeProposedBuffer(proposedTempPath: string, content: string): Promise<void> {
        const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === proposedTempPath);
        if (openDoc) {
            const fullRange = new vscode.Range(
                openDoc.positionAt(0),
                openDoc.positionAt(openDoc.getText().length)
            );
            const edit = new vscode.WorkspaceEdit();
            edit.replace(openDoc.uri, fullRange, content);
            await vscode.workspace.applyEdit(edit);
            await openDoc.save();
        } else {
            await fs.promises.writeFile(proposedTempPath, content, 'utf8');
        }
    }

    public async updateProposedYaml(
        newProposedYaml: string,
        metaPatch?: Partial<PendingYamlSyncMeta>,
        kind?: AiChatYamlSyncKind
    ): Promise<PendingYamlSyncSession> {
        const session = this.getActiveSession(kind);
        if (!session) {
            throw new Error(`No pending ${kind ? this.getFileNameForKind(kind) : 'YAML'} sync session.`);
        }
        const normalized = String(newProposedYaml || '').replace(/\r\n/g, '\n');
        session.proposedYaml = normalized;
        if (metaPatch) {
            session.meta = { ...(session.meta || {}), ...metaPatch };
        }
        await this.writeProposedBuffer(session.proposedTempPath, normalized);
        await this.openDiffEditor(session.kind);
        return session;
    }

    public async resetProposal(kind?: AiChatYamlSyncKind): Promise<PendingYamlSyncSession> {
        const session = this.getActiveSession(kind);
        if (!session) {
            throw new Error(`No pending ${kind ? this.getFileNameForKind(kind) : 'YAML'} sync session.`);
        }
        await this.writeProposedBuffer(session.proposedTempPath, session.proposedYaml);
        await this.openDiffEditor(session.kind);
        return session;
    }

    public async clearSession(kind?: AiChatYamlSyncKind): Promise<PendingYamlSyncSession | undefined> {
        const session = this.getActiveSession(kind);
        if (!session) {
            return undefined;
        }
        this.activeSession = undefined;
        await this.closeDiffTabs(session.currentTempPath, session.proposedTempPath);
        await fs.promises.rm(session.currentTempPath, { force: true }).catch(() => {});
        await fs.promises.rm(session.proposedTempPath, { force: true }).catch(() => {});
        return session;
    }

    public async buildArtifact(
        artifactKind: 'diff' | 'proposed',
        syncKind?: AiChatYamlSyncKind
    ): Promise<{ text: string; filename: string; label: string; session: PendingYamlSyncSession }> {
        const session = this.getActiveSession(syncKind);
        if (!session) {
            throw new Error(`No pending ${syncKind ? this.getFileNameForKind(syncKind) : 'YAML'} sync session.`);
        }
        const liveProposed = await this.readLiveProposedYaml(session.kind);
        const text = artifactKind === 'diff'
            ? this.buildUnifiedDiffText(session.currentYaml, liveProposed, session.fileName)
            : liveProposed;
        const label = artifactKind === 'diff'
            ? `Diff vs current ${session.fileName}`
            : `Proposed ${session.fileName}`;
        const filename = artifactKind === 'diff'
            ? `${session.fileName}.diff`
            : `proposed-${session.fileName}`;
        return { text, filename, label, session };
    }

    public async closeDiffTabs(currentPath: string, proposedPath: string): Promise<void> {
        const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === proposedPath);
        if (openDoc?.isDirty) {
            await openDoc.save().then(undefined, () => {});
        }
        const tabGroupsApi = (vscode.window as unknown as {
            tabGroups?: {
                all: ReadonlyArray<{ tabs: ReadonlyArray<{ input?: unknown }> }>;
                close: (tabs: ReadonlyArray<unknown>, preserveFocus?: boolean) => Thenable<boolean>;
            };
        }).tabGroups;
        if (!tabGroupsApi) {
            return;
        }
        const tabsToClose: unknown[] = [];
        for (const group of tabGroupsApi.all) {
            for (const tab of group.tabs) {
                const input = tab.input as { original?: vscode.Uri; modified?: vscode.Uri; uri?: vscode.Uri } | undefined;
                const matchesDiff = input?.original?.fsPath === currentPath || input?.modified?.fsPath === proposedPath;
                const matchesSingle = input?.uri?.fsPath === currentPath || input?.uri?.fsPath === proposedPath;
                if (matchesDiff || matchesSingle) {
                    tabsToClose.push(tab);
                }
            }
        }
        if (tabsToClose.length > 0) {
            await tabGroupsApi.close(tabsToClose, true).then(undefined, () => {});
        }
    }

    public buildUnifiedDiffText(oldText: string, newText: string, fileName = 'models.yaml'): string {
        const a = String(oldText || '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
        const b = String(newText || '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
        const oldLines = a.length === 1 && a[0] === '' ? [] : a;
        const newLines = b.length === 1 && b[0] === '' ? [] : b;
        const m = oldLines.length;
        const n = newLines.length;

        type DiffRow = { type: 'ctx' | 'del' | 'add'; oldLine: number | null; newLine: number | null; text: string };
        const rows: DiffRow[] = [];
        if (m * n > 400000) {
            oldLines.forEach((text, idx) => rows.push({ type: 'del', oldLine: idx + 1, newLine: null, text }));
            newLines.forEach((text, idx) => rows.push({ type: 'add', oldLine: null, newLine: idx + 1, text }));
        } else {
            const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
            for (let i = m - 1; i >= 0; i--) {
                for (let j = n - 1; j >= 0; j--) {
                    dp[i][j] = oldLines[i] === newLines[j]
                        ? dp[i + 1][j + 1] + 1
                        : Math.max(dp[i + 1][j], dp[i][j + 1]);
                }
            }
            let i = 0;
            let j = 0;
            while (i < m && j < n) {
                if (oldLines[i] === newLines[j]) {
                    rows.push({ type: 'ctx', oldLine: i + 1, newLine: j + 1, text: oldLines[i] });
                    i++;
                    j++;
                } else if (dp[i + 1][j] >= dp[i][j + 1]) {
                    rows.push({ type: 'del', oldLine: i + 1, newLine: null, text: oldLines[i] });
                    i++;
                } else {
                    rows.push({ type: 'add', oldLine: null, newLine: j + 1, text: newLines[j] });
                    j++;
                }
            }
            while (i < m) {
                rows.push({ type: 'del', oldLine: i + 1, newLine: null, text: oldLines[i] });
                i++;
            }
            while (j < n) {
                rows.push({ type: 'add', oldLine: null, newLine: j + 1, text: newLines[j] });
                j++;
            }
        }

        const changeIndices: number[] = [];
        rows.forEach((r, idx) => {
            if (r.type !== 'ctx') {
                changeIndices.push(idx);
            }
        });
        if (changeIndices.length === 0) {
            const body = rows.map((r) => ` ${r.text}`).join('\n');
            return `# No changes vs current ${fileName}\n${body}${body ? '\n' : ''}`;
        }

        const context = 3;
        const ranges: Array<{ start: number; end: number }> = [];
        for (const idx of changeIndices) {
            const start = Math.max(0, idx - context);
            const end = Math.min(rows.length - 1, idx + context);
            if (ranges.length > 0 && start <= ranges[ranges.length - 1].end + 1) {
                ranges[ranges.length - 1].end = Math.max(ranges[ranges.length - 1].end, end);
            } else {
                ranges.push({ start, end });
            }
        }

        const lines = [`--- a/${fileName}`, `+++ b/${fileName}`];
        for (const range of ranges) {
            const slice = rows.slice(range.start, range.end + 1);
            const oldCount = slice.filter((r) => r.type !== 'add').length;
            const newCount = slice.filter((r) => r.type !== 'del').length;
            const firstOld = slice.find((r) => r.oldLine !== null)?.oldLine ?? 1;
            const firstNew = slice.find((r) => r.newLine !== null)?.newLine ?? 1;
            lines.push(`@@ -${oldCount === 0 ? 0 : firstOld},${oldCount} +${newCount === 0 ? 0 : firstNew},${newCount} @@`);
            for (const r of slice) {
                const sign = r.type === 'add' ? '+' : (r.type === 'del' ? '-' : ' ');
                lines.push(`${sign}${r.text}`);
            }
        }
        return `${lines.join('\n')}\n`;
    }
}
