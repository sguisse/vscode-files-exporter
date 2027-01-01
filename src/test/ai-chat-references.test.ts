import * as assert from 'assert';
import { AiChatConfigService, GEMINI_SKILLS_URL, normalizeGeminiSkillsUrl } from '../services/ai-chat/ai-chat-config.service';
import { AiChatNotebookItem, AiChatTargetNotebooksConfig } from '../interfaces/ai-chat.interface';
import {
    buildExternalFileFingerprint,
    computePreFlightBudget,
    computeSessionAttachmentDelta,
    hasExtraSkillPatchConflict,
    parseNotebookDateMs,
    SessionAttachmentLedgerEntry,
    sortExtraSkills,
    sortNotebooks,
    sortNotebooksAlphabetically
} from '../services/ai-chat/ai-chat-references.util';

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

        const reattached = computeSessionAttachmentDelta({
            isNewSession: false,
            attachPolicy: 'new-session-or-changed',
            previousLedger: ledgerAfterT1,
            selectedNotebookIds: ['nb-1'],
            candidateFiles: [fileA1],
            reattachedFilePaths: ['/export/codebase.yaml']
        });
        assert.deepStrictEqual(reattached.notebooksToAttach, []);
        assert.deepStrictEqual(reattached.filesToAttach, ['/export/codebase.yaml']);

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

    test('parseNotebookDateMs and sortNotebooks support English/French creation dates and latest modification', () => {
        assert.strictEqual(parseNotebookDateMs('Date de création : décembre 8, 2026'), Date.UTC(2026, 11, 8));
        assert.strictEqual(parseNotebookDateMs('Created Sep 12, 2026'), Date.UTC(2026, 8, 12));
        assert.strictEqual(parseNotebookDateMs('13 décembre 2026'), Date.UTC(2026, 11, 13));

        const sample: AiChatNotebookItem[] = [
            { id: 'vfe', title: '🔥 vscode-file-exporter - codebase sync', createdLabel: 'Date de création : décembre 8, 2026', recentOrder: 1, matchTexts: [] },
            { id: 'bmad', title: '01 - SDLC + BMAD V6.12 Method', createdLabel: 'Date de création : septembre 12, 2026', recentOrder: 2, matchTexts: [] },
            { id: 'pre', title: '🔥 Preseason Component Planning - codebase sync', createdLabel: 'Date de création : décembre 24, 2026', recentOrder: 4, matchTexts: [] },
            { id: 'smart', title: '🔥 Smart Supply - codebase sync', createdLabel: 'Date de création : décembre 13, 2026', lastModifiedAt: '2026-12-28T14:00:00.000Z', recentOrder: 7, matchTexts: [] }
        ];

        assert.deepStrictEqual(
            sortNotebooks(sample, 'created-desc').map((n) => n.id),
            ['pre', 'smart', 'vfe', 'bmad']
        );
        assert.deepStrictEqual(
            sortNotebooks(sample, 'created-asc').map((n) => n.id),
            ['bmad', 'vfe', 'smart', 'pre']
        );
        assert.deepStrictEqual(
            sortNotebooks(sample, 'modified-desc').map((n) => n.id),
            ['smart', 'vfe', 'bmad', 'pre']
        );
    });

    test('sortExtraSkills supports alphabetical, creation date, and latest modification ordering', () => {
        const skills = [
            { id: 'ux', name: '🎨 UX Reviewer', createdAt: '2026-12-10T10:00:00.000Z', modifiedAt: '2026-12-20T09:00:00.000Z' },
            { id: 'arch', name: '01 - Architect', createdAt: '2026-11-05T08:00:00.000Z', modifiedAt: '2026-12-26T15:00:00.000Z' },
            { id: 'sec', name: 'Security Auditor', createdAt: '2026-12-24T12:00:00.000Z', modifiedAt: '2026-12-24T12:00:00.000Z' }
        ];

        assert.deepStrictEqual(
            sortExtraSkills(skills, 'alpha-asc').map((s) => s.id),
            ['arch', 'sec', 'ux']
        );
        assert.deepStrictEqual(
            sortExtraSkills(skills, 'alpha-desc').map((s) => s.id),
            ['ux', 'sec', 'arch']
        );
        assert.deepStrictEqual(
            sortExtraSkills(skills, 'created-desc').map((s) => s.id),
            ['sec', 'ux', 'arch']
        );
        assert.deepStrictEqual(
            sortExtraSkills(skills, 'created-asc').map((s) => s.id),
            ['arch', 'ux', 'sec']
        );
        assert.deepStrictEqual(
            sortExtraSkills(skills, 'modified-desc').map((s) => s.id),
            ['arch', 'sec', 'ux']
        );
        assert.deepStrictEqual(
            sortExtraSkills(skills, 'modified-asc').map((s) => s.id),
            ['ux', 'sec', 'arch']
        );
    });

    test('normalizeGeminiSkillsUrl upgrades legacy /skills URL to /customize/skills', () => {
        assert.strictEqual(normalizeGeminiSkillsUrl(), GEMINI_SKILLS_URL);
        assert.strictEqual(normalizeGeminiSkillsUrl('https://gemini.google.com/skills'), GEMINI_SKILLS_URL);
        assert.strictEqual(normalizeGeminiSkillsUrl('https://gemini.google.com/skills/'), GEMINI_SKILLS_URL);
        assert.strictEqual(normalizeGeminiSkillsUrl('https://gemini.google.com/customize/skills'), GEMINI_SKILLS_URL);
        assert.strictEqual(normalizeGeminiSkillsUrl('https://custom.example/skills'), 'https://custom.example/skills');
    });
});
