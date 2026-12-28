import * as assert from 'assert';
import { AiChatConfigService } from '../services/ai-chat-config.service';
import { AiChatNotebookItem, AiChatTargetNotebooksConfig } from '../interfaces/ai-chat.interface';
import {
    buildExternalFileFingerprint,
    computePreFlightBudget,
    computeSessionAttachmentDelta,
    hasExtraSkillPatchConflict,
    SessionAttachmentLedgerEntry,
    sortNotebooksAlphabetically
} from '../services/ai-chat-references.util';

suite('AI Chat References (Story S6)', () => {
    const createConfigService = (): AiChatConfigService => {
        const fakeConfigService = {
            getAiChatRawConfigSetting: () => '',
            getAiChatHistoryPath: () => '/tmp/ai-chat-history.jsonl',
            getAiChatResponseTimeoutSeconds: () => 60,
            getAiChatHeadless: () => false
        } as any;
        return new AiChatConfigService(fakeConfigService, '/tmp/ext', '/tmp/storage');
    };

    test('sortNotebooksAlphabetically ignores leading emojis, accents, and uses natural numeric ordering', () => {
        const svc = createConfigService();
        const unsorted: AiChatNotebookItem[] = [
            { id: 'z', title: '🔥 vscode-file-exporter - codebase sync', matchTexts: [] },
            { id: 'n10', title: '10 - Advanced Patterns', matchTexts: [] },
            { id: 'n2', title: '02 - Architecture', matchTexts: [] },
            { id: 'a', title: 'Économie & Budget', matchTexts: [] },
            { id: 'b', title: '🔥 Bom-Manager - codebase sync', matchTexts: [] },
            { id: 'm', title: 'Modular Audit Orchestration', matchTexts: [] }
        ];

        const sorted = sortNotebooksAlphabetically(unsorted);
        assert.deepStrictEqual(
            sorted.map((item) => item.id),
            ['n2', 'n10', 'b', 'a', 'm', 'z']
        );
    });

    test('mergeNotebooksForTarget preserves custom alias, tags, and matchTexts on existing entries', () => {
        const svc = createConfigService();
        const existing: AiChatTargetNotebooksConfig = {
            targetId: 'google-gemini',
            notebooks: [
                {
                    id: 'bom-manager-codebase-sync',
                    title: '🔥 Bom-Manager - codebase sync',
                    sourcesCount: 4,
                    createdLabel: 'Created Dec 8, 2026',
                    matchTexts: ['🔥 Bom-Manager - codebase sync', 'Bom-Manager custom alias'],
                    alias: 'BOM',
                    tags: ['backend', 'core']
                }
            ]
        };
        const scraped: AiChatNotebookItem[] = [
            {
                id: 'bom-manager-codebase-sync',
                title: '🔥 Bom-Manager - codebase sync',
                sourcesCount: 7,
                createdLabel: 'Created Dec 28, 2026',
                matchTexts: ['🔥 Bom-Manager - codebase sync']
            }
        ];

        const { mergedTarget, summary } = svc.mergeNotebooksForTarget(existing, 'google-gemini', scraped, {
            ignoreCountsOnly: false
        });
        assert.strictEqual(summary.added, 0);
        assert.strictEqual(summary.removed, 0);
        assert.strictEqual(summary.countsChanged, 1);
        assert.strictEqual(summary.hasStructuralChanges, false);
        assert.strictEqual(mergedTarget.notebooks[0].sourcesCount, 7);
        assert.strictEqual(mergedTarget.notebooks[0].alias, 'BOM');
        assert.deepStrictEqual(mergedTarget.notebooks[0].tags, ['backend', 'core']);
        assert.ok(mergedTarget.notebooks[0].matchTexts.includes('Bom-Manager custom alias'));
    });

    test('mergeNotebooksForTarget ignoreCountsOnly keeps existing sourcesCount and createdLabel', () => {
        const svc = createConfigService();
        const existing: AiChatTargetNotebooksConfig = {
            targetId: 'google-gemini',
            notebooks: [
                {
                    id: 'doc-gen-toolbox',
                    title: '🔥 doc-gen-toolbox - codebase sync',
                    sourcesCount: 12,
                    createdLabel: 'Created Dec 11, 2026',
                    matchTexts: ['🔥 doc-gen-toolbox - codebase sync']
                }
            ]
        };
        const scraped: AiChatNotebookItem[] = [
            {
                id: 'doc-gen-toolbox',
                title: '🔥 doc-gen-toolbox - codebase sync',
                sourcesCount: 15,
                createdLabel: 'Created Dec 28, 2026',
                matchTexts: ['🔥 doc-gen-toolbox - codebase sync']
            }
        ];

        const { mergedTarget, summary } = svc.mergeNotebooksForTarget(existing, 'google-gemini', scraped, {
            ignoreCountsOnly: true
        });
        assert.strictEqual(summary.countsChanged, 1);
        assert.strictEqual(summary.ignoreCountsOnly, true);
        assert.strictEqual(mergedTarget.notebooks[0].sourcesCount, 12);
        assert.strictEqual(mergedTarget.notebooks[0].createdLabel, 'Created Dec 11, 2026');
    });

    test('mergeNotebooksForTarget avoids overwriting full title with CSS-truncated scraped title', () => {
        const svc = createConfigService();
        const existing: AiChatTargetNotebooksConfig = {
            targetId: 'google-gemini',
            notebooks: [
                {
                    id: 'preseason-planning',
                    title: '🔥 Preseason Component Planning - codebase sync',
                    sourcesCount: 11,
                    createdLabel: 'Created Dec 24, 2026',
                    matchTexts: ['🔥 Preseason Component Planning - codebase sync']
                }
            ]
        };
        const scraped: AiChatNotebookItem[] = [
            {
                id: 'preseason-planning-truncated',
                title: '🔥 Preseason Component Planning - codebase s...',
                sourcesCount: 11,
                createdLabel: 'Created Dec 24, 2026',
                matchTexts: ['🔥 Preseason Component Planning - codebase s...']
            }
        ];

        const { mergedTarget, summary } = svc.mergeNotebooksForTarget(existing, 'google-gemini', scraped);
        assert.strictEqual(summary.added, 0);
        assert.strictEqual(summary.removed, 0);
        assert.strictEqual(mergedTarget.notebooks[0].title, '🔥 Preseason Component Planning - codebase sync');
    });

    test('Extra Skill patch conflict detection flags prose-only skills when patch mode is active', () => {
        assert.strictEqual(
            hasExtraSkillPatchConflict(true, { description: 'UX review', instructions: 'Do not output a patch. Write markdown report only.' }),
            true
        );
        assert.strictEqual(
            hasExtraSkillPatchConflict(false, { description: 'UX review', instructions: 'Do not output a patch. Write markdown report only.' }),
            false
        );
        assert.strictEqual(
            hasExtraSkillPatchConflict(true, { description: 'Spring auditor', instructions: 'Return unified diff fixes for Spring Boot 4.' }),
            false
        );
    });

    test('Session Attachment Ledger delta upload detects changed file mtime/size and resets on New Session', () => {
        const fileA1 = { path: '/export/codebase.yaml', sizeBytes: 1024, mtimeMs: 1000 };
        const fileA2 = { path: '/export/codebase.yaml', sizeBytes: 1080, mtimeMs: 2000 };
        const fileB = { path: '/src/app.ts', sizeBytes: 512, mtimeMs: 1500 };

        const t1 = computeSessionAttachmentDelta({
            isNewSession: true,
            attachPolicy: 'new-session-or-changed',
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA1]
        });
        assert.deepStrictEqual(t1.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t1.filesToAttach, ['/export/codebase.yaml']);

        const ledgerAfterT1: SessionAttachmentLedgerEntry = {
            notebooks: new Map([['nb-1', 1]]),
            files: new Map([['/export/codebase.yaml', { fingerprint: buildExternalFileFingerprint(fileA1), turn: 1 }]])
        };

        // Turn 2: unchanged file skipped, newly added file sent
        const t2 = computeSessionAttachmentDelta({
            isNewSession: false,
            attachPolicy: 'new-session-or-changed',
            previousLedger: ledgerAfterT1,
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA1, fileB]
        });
        assert.deepStrictEqual(t2.notebooksToAttach, []);
        assert.deepStrictEqual(t2.filesToAttach, ['/src/app.ts']);

        // Turn 3: refreshed Latest Export (same path, new size/mtime) MUST re-upload
        const t3 = computeSessionAttachmentDelta({
            isNewSession: false,
            attachPolicy: 'new-session-or-changed',
            previousLedger: ledgerAfterT1,
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA2]
        });
        assert.deepStrictEqual(t3.notebooksToAttach, []);
        assert.deepStrictEqual(t3.filesToAttach, ['/export/codebase.yaml']);

        // New session resets ledger
        const t4 = computeSessionAttachmentDelta({
            isNewSession: true,
            attachPolicy: 'new-session-or-changed',
            previousLedger: ledgerAfterT1,
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA1]
        });
        assert.deepStrictEqual(t4.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t4.filesToAttach, ['/export/codebase.yaml']);

        // Policy 'always' bypasses ledger
        const t5 = computeSessionAttachmentDelta({
            isNewSession: false,
            attachPolicy: 'always',
            previousLedger: ledgerAfterT1,
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA1]
        });
        assert.deepStrictEqual(t5.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t5.filesToAttach, ['/export/codebase.yaml']);
    });

    test('computePreFlightBudget classifies healthy, warning, and error levels', () => {
        const healthy = computePreFlightBudget({ promptText: 'hello world', extraSkillTexts: [], fileBytes: 1024, missingCount: 0 });
        assert.strictEqual(healthy.level, 'healthy');
        const broken = computePreFlightBudget({ promptText: 'hello world', extraSkillTexts: [], fileBytes: 0, missingCount: 1 });
        assert.strictEqual(broken.level, 'error');
        const warn = computePreFlightBudget({ promptText: 'a'.repeat(52000), extraSkillTexts: [], fileBytes: 0, missingCount: 0 });
        assert.strictEqual(warn.level, 'warn');
    });
});
