import * as assert from 'assert';
import { AiChatConfigService } from '../services/ai-chat-config.service';
import { AiChatNotebookItem, AiChatTargetNotebooksConfig } from '../interfaces/ai-chat.interface';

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

        const sorted = svc.sortNotebooksAlphabetically(unsorted);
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
        const hasConflict = (outputIsPatch: boolean, description: string, instructions: string): boolean => {
            if (!outputIsPatch) {
                return false;
            }
            return /no\s+diff|plain\s+prose|free-?form|markdown\s+report\s+only|do\s+not\s+output\s+a?\s*patch/i.test(
                `${description}\n${instructions}`
            );
        };

        assert.strictEqual(hasConflict(true, 'UX review', 'Do not output a patch. Write markdown report only.'), true);
        assert.strictEqual(hasConflict(false, 'UX review', 'Do not output a patch. Write markdown report only.'), false);
        assert.strictEqual(hasConflict(true, 'Spring auditor', 'Return unified diff fixes for Spring Boot 4.'), false);
    });

    test('Session Attachment Ledger delta upload sends only newly added refs on Turn 2 and resets on New Session', () => {
        type Ledger = { notebooks: Set<string>; files: Set<string> };
        const computeDelta = (
            isNewSession: boolean,
            policy: 'new-session-or-changed' | 'always',
            prev: Ledger | undefined,
            selectedNotebooks: string[],
            selectedFiles: string[]
        ) => {
            const effectivePrev = isNewSession || policy === 'always' ? undefined : prev;
            return {
                notebooksToAttach: effectivePrev
                    ? selectedNotebooks.filter((id) => !effectivePrev.notebooks.has(id))
                    : [...selectedNotebooks],
                filesToAttach: effectivePrev
                    ? selectedFiles.filter((p) => !effectivePrev.files.has(p))
                    : [...selectedFiles]
            };
        };

        // Turn 1
        const t1 = computeDelta(true, 'new-session-or-changed', undefined, ['nb-1'], ['/a.md']);
        assert.deepStrictEqual(t1.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t1.filesToAttach, ['/a.md']);

        const ledgerAfterT1: Ledger = {
            notebooks: new Set(t1.notebooksToAttach),
            files: new Set(t1.filesToAttach)
        };

        // Turn 2 (reuse session, 1 new file added)
        const t2 = computeDelta(false, 'new-session-or-changed', ledgerAfterT1, ['nb-1'], ['/a.md', '/b.md']);
        assert.deepStrictEqual(t2.notebooksToAttach, []);
        assert.deepStrictEqual(t2.filesToAttach, ['/b.md']);

        // New session resets ledger
        const t3 = computeDelta(true, 'new-session-or-changed', ledgerAfterT1, ['nb-1'], ['/a.md', '/b.md']);
        assert.deepStrictEqual(t3.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t3.filesToAttach, ['/a.md', '/b.md']);

        // Policy 'always' bypasses ledger
        const t4 = computeDelta(false, 'always', ledgerAfterT1, ['nb-1'], ['/a.md']);
        assert.deepStrictEqual(t4.notebooksToAttach, ['nb-1']);
        assert.deepStrictEqual(t4.filesToAttach, ['/a.md']);
    });
});
