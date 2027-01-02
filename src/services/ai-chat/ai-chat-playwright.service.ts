import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatModelOption,
    AiChatNotebookItem,
    AiChatPlaywrightRunResult,
    AiChatPromptRequest,
    AiChatSkillDefinition,
    AiChatTargetConfig,
    AiChatTargetModelsConfig
} from '../../interfaces/ai-chat.interface';
import {
    BrowserDaemonService,
    PlaywrightLocatorLike,
    PlaywrightPageLike
} from '../browser-daemon.service';
import { normalizeGeminiSkillsUrl } from './ai-chat-config.service';
import { parseAiChatResponse } from './ai-chat-response-parser.util';
import { parseSimpleYaml } from '../simple-yaml.util';

const GEMINI_MODEL_CHANGE_SETTLE_MS = 1500;
// ponytail: from a few observed Neon High runs (first keep-alive 38 B at 60s, slowest reply 85s); raise if real replies get cut.
const GEMINI_SILENT_STALL_MS = 90000;
const GEMINI_NO_CONTENT_STALL_MS = 150000;
const GEMINI_KEEP_ALIVE_MAX_BYTES = 100;

export interface AiChatProgressEvent {
    step: number;
    total: number;
    label: string;
    detail?: string;
    state?: 'running' | 'done' | 'error';
}

export interface AiChatPlaywrightOptions {
    profileDir: string;
    headless: boolean;
    idleTimeoutMs: number;
    debugDir: string;
    responseTimeoutMs?: number;
    targetModelsConfig?: AiChatTargetModelsConfig;
    selectedModelOption?: AiChatModelOption;
    notebooksToAttach?: AiChatNotebookItem[];
    filesToAttach?: string[];
    onStatus?: (message: string) => void;
    onProgress?: (event: AiChatProgressEvent) => void;
    onLog?: (line: string, level?: 'std' | 'debug' | 'info' | 'warn' | 'error' | 'success') => void;
    onStreamChunk?: (rawText: string) => void;
    signal?: AbortSignal;
}

export interface PulledSkillPayload {
    name: string;
    description: string;
    instructions: string;
    sourceUrl: string;
}

export interface PulledModelsPayload {
    targetModelsConfig: AiChatTargetModelsConfig;
    detectedModels: string[];
    detectedLevels: string[];
    sourceUrl: string;
}

export interface PulledNotebooksPayload {
    notebooks: AiChatNotebookItem[];
    sourceUrl: string;
}

export class AiChatPlaywrightService {
    private activeController?: AbortController;
    private sessionTurnCounts = new Map<string, number>();

    constructor(private readonly browserDaemon: BrowserDaemonService) {}

    public abort(): void {
        this.activeController?.abort();
    }

    private throwIfAborted(signal?: AbortSignal): void {
        if (signal?.aborted) {
            throw new Error('Stopped by user.');
        }
    }

    private async findFirstVisible(page: PlaywrightPageLike, selectors: string[], timeoutMs = 4000): Promise<PlaywrightLocatorLike | null> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            for (const selector of selectors) {
                try {
                    const locator = page.locator(selector).first();
                    if (await locator.isVisible()) {
                        return locator;
                    }
                } catch {
                    // Try next fallback selector
                }
            }
            await page.waitForTimeout(150);
        }
        return null;
    }

    private async findFirstVisibleMatch(
        page: PlaywrightPageLike,
        selectors: string[],
        timeoutMs = 4000,
        excludeAriaPattern?: RegExp
    ): Promise<{ locator: PlaywrightLocatorLike; selector: string } | null> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            for (const selector of selectors) {
                try {
                    const locator = page.locator(selector).first();
                    if (!(await locator.isVisible())) {
                        continue;
                    }
                    if (excludeAriaPattern) {
                        const ariaLabel = await locator.evaluate((el: any): string =>
                            String(el?.getAttribute?.('aria-label') || '')
                        );
                        if (excludeAriaPattern.test(ariaLabel)) {
                            continue;
                        }
                    }
                    return { locator, selector };
                } catch {
                    // Try next fallback selector
                }
            }
            await page.waitForTimeout(100);
        }
        return null;
    }

    private async findVisibleNow(
        page: PlaywrightPageLike,
        selectors: string[]
    ): Promise<{ locator: PlaywrightLocatorLike; selector: string } | null> {
        for (const selector of selectors) {
            try {
                const locator = page.locator(selector).first();
                if (await locator.isVisible()) {
                    return { locator, selector };
                }
            } catch {
                // Try next fallback selector
            }
        }
        return null;
    }

    private async getElementTextLength(locator: PlaywrightLocatorLike): Promise<number> {
        try {
            return await locator.evaluate((el: any): number =>
                String(el?.value ?? el?.innerText ?? el?.textContent ?? '').trim().length
            );
        } catch {
            return -1;
        }
    }

    private async findVisibleMenuItemByTexts(
        page: PlaywrightPageLike,
        texts: string[],
        timeoutMs = 2000
    ): Promise<{ locator: PlaywrightLocatorLike; text: string } | null> {
        const cleaned = texts.map((t) => t.trim()).filter(Boolean);
        if (cleaned.length === 0) {
            return null;
        }
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            for (const text of cleaned) {
                const safe = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                const selectors = [
                    `.cdk-overlay-pane [role="menuitem"]:has-text("${safe}")`,
                    `.cdk-overlay-pane [role="menuitemradio"]:has-text("${safe}")`,
                    `.cdk-overlay-pane [role="option"]:has-text("${safe}")`,
                    `.cdk-overlay-pane .mat-mdc-menu-item:has-text("${safe}")`,
                    `.cdk-overlay-pane [aria-haspopup="menu"]:has-text("${safe}")`,
                    `.cdk-overlay-pane button:has-text("${safe}")`,
                    `[role="menu"] [role="menuitem"]:has-text("${safe}")`,
                    `[role="menu"] button:has-text("${safe}")`
                ];
                for (const selector of selectors) {
                    try {
                        const locator = page.locator(selector).first();
                        if (await locator.isVisible()) {
                            return { locator, text };
                        }
                    } catch {
                        // Try next menu selector
                    }
                }
            }
            await page.waitForTimeout(100);
        }
        return null;
    }

    private async selectModelAndLevel(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        modelsConfig: AiChatTargetModelsConfig | undefined,
        option: AiChatModelOption | undefined,
        options: AiChatPlaywrightOptions
    ): Promise<void> {
        if (!modelsConfig || !option || option.modelMatchTexts.length === 0) {
            return;
        }
        const isGemini = new URL(target.baseUrl).hostname === 'gemini.google.com';
        const pickerSelectors = modelsConfig.pickerSelectors.length > 0
            ? modelsConfig.pickerSelectors
            : ['button[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button', 'button.input-area-switch'];

        const knownModelTexts = Array.from(new Set(
            modelsConfig.options
                .flatMap((o) => [o.model, ...o.modelMatchTexts])
                .concat(['Auto', 'Helium', 'Neon', 'Carbon', 'Fast', 'Thinking', 'Pro', 'Flash'])
                .map((t) => t.trim())
                .filter(Boolean)
        ));

        const pickerExclude = /upload|import|add|ajouter|tool|outil|micro|voice|dictat|send|envoyer|feedback|commentaire/i;

        // Reads the picker button only ("Neon Élevé", "Helium", "Auto"); nothing is clicked.
        const compact = (text: string) => text.normalize('NFC').replace(/keyboard_arrow_down|arrow_drop_down|expand_more|\s+/g, '').toLowerCase();
        const readSelection = async (): Promise<{ label: string; modelOk: boolean; levelOk: boolean }> => {
            const match = await this.findFirstVisibleMatch(page, pickerSelectors, 1500, pickerExclude);
            const text = match ? await match.locator.innerText().catch(() => '') : '';
            const shown = compact(text);
            const models = [option.model, ...option.modelMatchTexts].filter(Boolean).map(compact);
            const levels = ['', ...modelsConfig.options.flatMap((o) => o.levelMatchTexts).map(compact)];
            return {
                label: text.replace(/\s+/g, ' ').trim(),
                modelOk: models.some((model) => levels.some((level) => shown === model + level)),
                levelOk: models.some((model) => option.levelMatchTexts.some((level) => shown === model + compact(level)))
            };
        };
        const needsLevel = option.levelMatchTexts.length > 0 && modelsConfig.levelMenuTexts.length > 0;
        const levelAlreadyOk = (label: string) => options.onLog?.(`No need to change LLM level, already OK ("${label}").`, 'info');

        const openPicker = async (): Promise<boolean> => {
            const match = await this.findFirstVisibleMatch(page, pickerSelectors, 1500, pickerExclude);
            if (match) {
                const btnText = (await match.locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
                options.onLog?.(`[debug] Clicking model picker (${match.selector}, text="${btnText}")`, 'debug');
                await match.locator.click();
                await page.waitForTimeout(300);
                return true;
            }
            for (const text of knownModelTexts) {
                const safe = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                const btn = page.locator(`input-area-v2 button:has-text("${safe}"), .input-area-container button:has-text("${safe}"), bard-mode-switcher button:has-text("${safe}")`).first();
                if (await btn.isVisible().catch(() => false)) {
                    const btnText = (await btn.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
                    options.onLog?.(`[debug] Clicking model picker by label ("${btnText}")`, 'debug');
                    await btn.click();
                    await page.waitForTimeout(300);
                    return true;
                }
            }
            return false;
        };

        const current = await readSelection();
        if (current.modelOk) {
            options.onLog?.(`No need to change LLM, already OK ("${current.label}").`, 'info');
            if (!needsLevel) {
                return;
            }
            if (current.levelOk) {
                levelAlreadyOk(current.label);
                return;
            }
        }

        options.onLog?.(`[debug] Selecting model "${option.label}"...`, 'debug');
        if (!(await openPicker())) {
            options.onLog?.(`Model picker button not found; keeping current model instead of "${option.label}".`, 'warn');
            return;
        }

        if (!current.modelOk) {
            const modelItem = await this.findVisibleMenuItemByTexts(page, option.modelMatchTexts, 2000);
            if (!modelItem) {
                const overlayText = await page.locator('.cdk-overlay-pane').first().innerText().catch(() => '');
                if (overlayText.trim()) {
                    options.onLog?.(`[debug] Opened overlay text: ${overlayText.replace(/\s+/g, ' ').trim().slice(0, 200)}`, 'debug');
                }
                options.onLog?.(`Model menu item not found for "${option.label}"; closing menu.`, 'warn');
                await page.keyboard.press('Escape');
                return;
            }
            await modelItem.locator.click();
            await page.waitForTimeout(isGemini ? GEMINI_MODEL_CHANGE_SETTLE_MS : 300);
            options.onLog?.(`[debug] Selected model item "${modelItem.text}".`, 'debug');

            // Gemini can keep the level across a model change.
            const updated = needsLevel ? await readSelection() : undefined;
            if (updated?.levelOk) {
                levelAlreadyOk(updated.label);
                return;
            }
        }

        if (needsLevel) {
            let levelTrigger = await this.findVisibleMenuItemByTexts(page, modelsConfig.levelMenuTexts, 700);
            let levelItem = !levelTrigger
                ? await this.findVisibleMenuItemByTexts(page, option.levelMatchTexts, 350)
                : null;
            if (!levelTrigger && !levelItem) {
                if (await openPicker()) {
                    levelItem = await this.findVisibleMenuItemByTexts(page, option.levelMatchTexts, 350);
                    if (!levelItem) {
                        levelTrigger = await this.findVisibleMenuItemByTexts(page, modelsConfig.levelMenuTexts, 1500);
                    }
                }
            }
            if (levelItem) {
                await levelItem.locator.click();
                await page.waitForTimeout(isGemini ? GEMINI_MODEL_CHANGE_SETTLE_MS : 250);
                options.onLog?.(`[debug] Selected inline reflection level "${levelItem.text}".`, 'debug');
                return;
            }
            if (!levelTrigger) {
                options.onLog?.(`Reflection level menu not available for "${option.label}".`, 'warn');
                await page.keyboard.press('Escape');
                return;
            }
            const hoverFn = (levelTrigger.locator as any).hover;
            if (typeof hoverFn === 'function') {
                await hoverFn.call(levelTrigger.locator).catch(() => {});
                await page.waitForTimeout(isGemini ? GEMINI_MODEL_CHANGE_SETTLE_MS : 250);
                levelItem = await this.findVisibleMenuItemByTexts(page, option.levelMatchTexts, 450);
            }
            if (!levelItem) {
                await levelTrigger.locator.click();
                await page.waitForTimeout(isGemini ? GEMINI_MODEL_CHANGE_SETTLE_MS : 250);
                levelItem = await this.findVisibleMenuItemByTexts(page, option.levelMatchTexts, 2000);
            }
            if (levelItem) {
                await levelItem.locator.click();
                await page.waitForTimeout(isGemini ? GEMINI_MODEL_CHANGE_SETTLE_MS : 250);
                options.onLog?.(`[debug] Selected reflection level "${levelItem.text}".`, 'debug');
            } else {
                options.onLog?.(`Reflection level option not found for "${option.label}"; closing menu.`, 'warn');
                await page.keyboard.press('Escape');
            }
        }
    }

    private async waitForAuthAndReady(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        readySelectors: string[],
        options: AiChatPlaywrightOptions
    ): Promise<PlaywrightLocatorLike> {
        const deadline = Date.now() + target.timing.signInTimeoutMs;
        let notifiedSignIn = false;
        // Gemini shows a temporary textarea before its editor loads; a locator bound to it cannot be used later.
        if (new URL(target.baseUrl).hostname === 'gemini.google.com') {
            readySelectors = readySelectors.filter((selector) => selector !== 'textarea');
        }
        while (Date.now() < deadline) {
            this.throwIfAborted(options.signal);
            const currentUrl = page.url();
            if (/accounts\.google\.com|signin/i.test(currentUrl) && !notifiedSignIn) {
                notifiedSignIn = true;
                if (options.headless) {
                    options.onLog?.('Google authentication required in headless mode; switching automatically to visible Chrome window...', 'warn');
                    options.onProgress?.({ step: 2, total: 5, label: 'Switching to visible mode', detail: 'Google SSO required', state: 'running' });
                    const err = new Error('AUTH_REQUIRED') as Error & { code?: string };
                    err.code = 'AUTH_REQUIRED';
                    throw err;
                }
                const signInMsg = 'Waiting for Google SSO sign-in in the Chrome window...';
                options.onStatus?.(signInMsg);
                options.onLog?.(signInMsg);
                options.onProgress?.({ step: 2, total: 5, label: 'Waiting for Google SSO', detail: signInMsg, state: 'running' });
            }
            const ready = await this.findFirstVisible(page, readySelectors, 1000);
            if (ready) {
                return ready;
            }
            await page.waitForTimeout(300);
        }
        throw new Error(`Timed out waiting for ${target.name} UI to become ready. Check selectors in targets.yaml or sign in.`);
    }

    private async captureDebugScreenshot(page: PlaywrightPageLike, debugDir: string, prefix: string): Promise<string | undefined> {
        try {
            await fs.promises.mkdir(debugDir, { recursive: true });
            const filePath = path.join(debugDir, `${prefix}-${Date.now()}.png`);
            await page.screenshot({ path: filePath, fullPage: false });
            return filePath;
        } catch {
            return undefined;
        }
    }

    private async countResponses(page: PlaywrightPageLike, selectors: string[]): Promise<number> {
        for (const selector of selectors) {
            try {
                const count = await page.locator(selector).count();
                if (count > 0) {
                    return count;
                }
            } catch {
                // ignore invalid selector
            }
        }
        return 0;
    }

    private async extractLatestResponseMarkdown(page: PlaywrightPageLike, selectors: string[]): Promise<string> {
        for (const selector of selectors) {
            try {
                const list = page.locator(selector);
                const count = await list.count();
                if (count === 0) {
                    continue;
                }
                const latest = list.nth(count - 1);
                const extracted = await latest.evaluate((root: any): string => {
                    const parts: string[] = [];
                    const walk = (node: any): void => {
                        if (!node) {
                            return;
                        }
                        if (node.nodeType === 3) {
                            parts.push(node.textContent || '');
                            return;
                        }
                        if (node.nodeType !== 1) {
                            return;
                        }
                        const tag = String(node.tagName || '').toLowerCase();
                        if (tag === 'pre') {
                            const codeEl = typeof node.querySelector === 'function' ? node.querySelector('code') : null;
                            const className = String(codeEl?.className || '');
                            const langMatch = className.match(/language-([a-zA-Z0-9_-]+)/);
                            const lang = langMatch ? langMatch[1] : '';
                            const codeText = String(codeEl ? codeEl.innerText : node.innerText || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
                            const fence = codeText.includes('```') ? '````' : '```';
                            parts.push(`\n${fence}${lang}\n${codeText}\n${fence}\n`);
                            return;
                        }
                        if (tag === 'br') {
                            parts.push('\n');
                            return;
                        }
                        if (tag === 'script' || tag === 'style' || tag === 'svg') {
                            return;
                        }
                        if (tag === 'hr') {
                            parts.push('\n---\n');
                            return;
                        }
                        const captureChildren = (): string => {
                            const start = parts.length;
                            const children = node.childNodes ? Array.from(node.childNodes) : [];
                            for (const child of children) {
                                walk(child);
                            }
                            return parts.splice(start).join('');
                        };
                        const wrapInline = (marker: string): void => {
                            const raw = captureChildren();
                            const trimmed = raw.trim();
                            if (!trimmed) {
                                parts.push(raw);
                                return;
                            }
                            const idx = raw.indexOf(trimmed);
                            parts.push(`${raw.slice(0, idx)}${marker}${trimmed}${marker}${raw.slice(idx + trimmed.length)}`);
                        };
                        if (/^h[1-6]$/.test(tag)) {
                            const level = Number(tag[1]);
                            const heading = captureChildren().replace(/\s+/g, ' ').trim();
                            if (heading) {
                                parts.push(`\n${'#'.repeat(level)} ${heading}\n\n`);
                            }
                            return;
                        }
                        if (tag === 'strong' || tag === 'b') {
                            wrapInline('**');
                            return;
                        }
                        if (tag === 'em' || tag === 'i') {
                            wrapInline('*');
                            return;
                        }
                        if (tag === 'code') {
                            const raw = captureChildren();
                            const tick = String.fromCharCode(96);
                            if (raw && !raw.includes('\n')) {
                                parts.push(`${tick}${raw}${tick}`);
                            } else {
                                parts.push(raw);
                            }
                            return;
                        }
                        if (tag === 'a') {
                            const label = captureChildren().trim();
                            const href = String(node.getAttribute?.('href') || '').trim();
                            if (label && /^https?:\/\//i.test(href)) {
                                parts.push(`[${label}](${href})`);
                            } else {
                                parts.push(label);
                            }
                            return;
                        }
                        if (tag === 'tr') {
                            const cellNodes = Array.from(node.children || []).filter((c: any) => /^(th|td)$/i.test(String(c?.tagName || '')));
                            if (cellNodes.length > 0) {
                                const cells = cellNodes.map((cell: any) => {
                                    const start = parts.length;
                                    const cellChildren = cell.childNodes ? Array.from(cell.childNodes) : [];
                                    for (const child of cellChildren) {
                                        walk(child);
                                    }
                                    return parts.splice(start).join('').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
                                });
                                parts.push(`| ${cells.join(' | ')} |\n`);
                                const isHeader = cellNodes.some((cell: any) => String(cell?.tagName || '').toLowerCase() === 'th');
                                if (isHeader) {
                                    parts.push(`| ${cells.map(() => '---').join(' | ')} |\n`);
                                }
                            }
                            return;
                        }
                        if (tag === 'li') {
                            const parent = node.parentElement;
                            const isOrdered = String(parent?.tagName || '').toLowerCase() === 'ol';
                            let prefix = '- ';
                            if (isOrdered && parent?.children) {
                                const siblings = Array.from(parent.children).filter((c: any) => String(c?.tagName || '').toLowerCase() === 'li');
                                const idx = siblings.indexOf(node);
                                prefix = `${idx >= 0 ? idx + 1 : 1}. `;
                            }
                            const itemText = captureChildren().replace(/\n+$/g, '').trim();
                            if (itemText) {
                                parts.push(`${prefix}${itemText}\n`);
                            }
                            return;
                        }
                        if (tag === 'blockquote') {
                            const quote = captureChildren().trim();
                            if (quote) {
                                parts.push(`\n${quote.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`);
                            }
                            return;
                        }
                        const isBlock = /^(p|div|ul|ol|section|article)$/.test(tag);
                        const children = node.childNodes ? Array.from(node.childNodes) : [];
                        for (const child of children) {
                            walk(child);
                        }
                        if (isBlock) {
                            parts.push('\n');
                        }
                    };
                    // A bare <model-response> also holds the thinking headline; only its answer block is the reply.
                    const isTurnWrapper = String(root.tagName || '').toLowerCase() === 'model-response';
                    const answer = isTurnWrapper
                        ? Array.from(root.querySelectorAll('message-content, .markdown')).find((el: any) => !el.closest('model-thoughts'))
                        : root;
                    walk(answer);
                    return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
                });
                if (extracted) {
                    return extracted;
                }
            } catch {
                // fallback to next selector
            }
        }
        return '';
    }

    private async readLatestResponseStatus(page: PlaywrightPageLike, selectors: string[]): Promise<string> {
        for (const selector of selectors) {
            try {
                const list = page.locator(selector);
                const count = await list.count();
                if (count === 0) {
                    continue;
                }
                const text = (await list.nth(count - 1).innerText()).replace(/\s+/g, ' ').trim();
                return text.length > 160 ? `${text.slice(0, 157)}...` : text;
            } catch {
                // try next selector
            }
        }
        return '';
    }

    private async readSessionTitle(page: PlaywrightPageLike, target: AiChatTargetConfig, fallbackName?: string): Promise<string> {
        for (const selector of target.selectors.sessionTitle) {
            try {
                const loc = page.locator(selector).first();
                if (await loc.isVisible()) {
                    const text = (await loc.innerText()).trim();
                    if (text) {
                        return text;
                    }
                }
            } catch {
                // try next selector
            }
        }
        if (fallbackName && fallbackName.trim()) {
            return fallbackName.trim();
        }
        try {
            const title = (await page.title()).replace(/\s*-\s*Google Gemini$/i, '').trim();
            if (title) {
                return title;
            }
        } catch {
            // ignore
        }
        return `${target.name} Session`;
    }

    private async findAttachmentMenuButton(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        options: AiChatPlaywrightOptions
    ): Promise<{ locator: PlaywrightLocatorLike; selector: string } | null> {
        const defaultSelectors = [
            'simplified-input-menu button[aria-haspopup="menu"]',
            'gem-icon-button.gem-menu-button button',
            'button[aria-label*="Importation et outils" i]',
            'button[aria-label*="Upload and tools" i]',
            'button[aria-label*="Open upload file menu" i]',
            'button[aria-label*="Ouvrir le menu d" i]',
            'button[aria-label*="Add files" i]',
            'button[aria-label*="Ajouter des fichiers" i]',
            'button[aria-label*="Add to prompt" i]',
            'button[aria-label*="Upload" i]',
            'button[aria-label*="Importer" i]',
            'button[aria-label*="Attach" i]',
            'button[aria-label*="Joindre" i]',
            'button[data-test-id*="upload" i]',
            'button[data-test-id*="attach" i]',
            'uploader button[aria-haspopup="menu"]',
            'uploader button',
            'file-uploader button',
            'input-area-v2 button.upload-card-button',
            'input-area-v2 button[aria-label*="Ajouter" i]',
            'input-area-v2 button[aria-label*="Add" i]',
            'input-area-v2 button:has(mat-icon[fonticon="add"])',
            'input-area-v2 button:has(mat-icon[fonticon="add_2"])',
            'input-area-v2 button:has(mat-icon[data-mat-icon-name="add"])',
            'input-area-v2 button:has(mat-icon[data-mat-icon-name="add_2"])',
            'input-area-v2 .leading-actions-wrapper button'
        ];
        const mergedSelectors = Array.from(new Set([
            ...(target.selectors.attachmentMenuButton || []),
            ...defaultSelectors
        ]));
        const excludePattern = /new chat|nouvelle discussion|send|envoyer|micro|voice|dictat|live|feedback|commentaire|share screen|partager|canvas|research|recherche|mode|model/i;

        const directMatch = await this.findFirstVisibleMatch(page, mergedSelectors, 3500, excludePattern);
        if (directMatch) {
            return directMatch;
        }

        const discovery = await page.locator('body').evaluate((body: any): {
            matched: boolean;
            reason: string;
            summary: string;
        } => {
            const doc = body?.ownerDocument;
            const win = doc?.defaultView;
            if (!doc || !win) {
                return { matched: false, reason: '', summary: 'no-document' };
            }
            const oldMarked: any[] = Array.from(doc.querySelectorAll('[data-vfe-attach-btn]'));
            for (const el of oldMarked) {
                el.removeAttribute?.('data-vfe-attach-btn');
            }
            const isElVisible = (el: any): boolean => {
                if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                const style = win.getComputedStyle(el);
                if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            };

            const inputCandidates: any[] = Array.from(
                doc.querySelectorAll('rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], [role="textbox"][contenteditable="true"], textarea')
            ).filter(isElVisible);
            const inputEl: any = inputCandidates[0] || null;
            let composer: any = inputEl?.closest?.('input-area-v2, .input-area-container, .input-area, fieldset, form') || null;
            if (!composer && inputEl) {
                let cur: any = inputEl.parentElement;
                for (let depth = 0; depth < 7 && cur && cur !== body; depth++) {
                    const rect = cur.getBoundingClientRect?.();
                    const btns: any[] = Array.from(cur.querySelectorAll('button, [role="button"]')).filter(isElVisible);
                    if (btns.length >= 2 && rect && rect.height <= 420) {
                        composer = cur;
                        break;
                    }
                    cur = cur.parentElement;
                }
            }
            if (!composer) {
                composer = doc.querySelector('input-area-v2, .input-area-container') || body;
            }
            const composerRect = composer.getBoundingClientRect?.() || { left: 0, width: 1000 };
            const buttons: any[] = Array.from(composer.querySelectorAll('button, [role="button"]')).filter((b: any) => {
                if (!isElVisible(b)) return false;
                if (b.disabled || b.getAttribute?.('aria-disabled') === 'true') return false;
                return true;
            });

            const excludeRe = /new chat|nouvelle|send|envoyer|micro|voice|dictat|live|feedback|commentaire|share|partager|canvas|research|recherche|auto|helium|neon|carbon|fast|thinking|pro|flash|submit|soumettre|stop|arr[eê]ter/i;
            const scored: Array<{ el: any; score: number; left: number; reason: string }> = [];
            const summaryParts: string[] = [];

            for (const btn of buttons) {
                const aria = String(btn.getAttribute?.('aria-label') || '').trim();
                const title = String(btn.getAttribute?.('title') || btn.getAttribute?.('mattooltip') || '').trim();
                const testId = String(btn.getAttribute?.('data-test-id') || btn.getAttribute?.('data-testid') || '').trim();
                const cls = String(btn.className || '').trim();
                const text = String(btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim();
                const icons: any[] = Array.from(btn.querySelectorAll('mat-icon, [fonticon], [data-mat-icon-name]'));
                const iconNames = icons.map((ic: any) => String(
                    ic.getAttribute?.('fonticon') || ic.getAttribute?.('data-mat-icon-name') || ic.textContent || ''
                ).trim()).filter(Boolean);
                const rect = btn.getBoundingClientRect();
                if (summaryParts.length < 15) {
                    summaryParts.push(
                        `[aria="${aria}" testId="${testId}" icon="${iconNames.join(',')}" text="${text.slice(0, 24)}"]`
                    );
                }

                const meta = `${aria} ${title} ${testId} ${text}`;
                if (excludeRe.test(meta)) {
                    continue;
                }
                const inUploader = Boolean(btn.closest?.('simplified-input-menu, gem-icon-button.gem-menu-button, uploader, file-uploader, [class*="upload" i]'));
                let score = 0;
                let reason = '';
                if (inUploader || /upload|import|importation|attach|joindre|fichier|file/i.test(`${aria} ${title} ${testId} ${cls}`)) {
                    score = 100;
                    reason = inUploader ? 'uploader-container' : `attr(${aria || testId || cls.slice(0, 24)})`;
                } else if (iconNames.some((n) => /^(add|add_2|add_circle|add_circle_outline|attach_file|upload|upload_file|\+)$/i.test(n)) || text === '+') {
                    score = 90;
                    reason = `icon(${iconNames.join(',') || '+'})`;
                } else if (/\b(add|ajouter|plus)\b/i.test(`${aria} ${title}`)) {
                    score = 70;
                    reason = `label(${aria || title})`;
                } else if (rect.width <= 56 && rect.height <= 56 && (!text || text === '+') && rect.left < composerRect.left + composerRect.width * 0.45) {
                    score = 40;
                    reason = 'leading-compact-icon-button';
                }
                if (score > 0) {
                    scored.push({ el: btn, score, left: rect.left, reason });
                }
            }

            scored.sort((a, b) => (b.score - a.score) || (a.left - b.left));
            const best = scored[0];
            if (best) {
                best.el.setAttribute('data-vfe-attach-btn', '1');
                return { matched: true, reason: best.reason, summary: summaryParts.join(' | ') };
            }
            return { matched: false, reason: '', summary: summaryParts.join(' | ') };
        }).catch(() => ({ matched: false, reason: '', summary: 'evaluate-failed' }));

        if (discovery.matched) {
            const loc = page.locator('[data-vfe-attach-btn="1"]').first();
            if (await loc.isVisible().catch(() => false)) {
                options.onLog?.(`[debug] Found attachment (+) button via composer DOM discovery (${discovery.reason})`, 'debug');
                return { locator: loc, selector: `dom-discovery:${discovery.reason}` };
            }
        }

        options.onLog?.(
            `[debug] Visible composer buttons (url=${page.url()}): ${discovery.summary || 'none'}`,
            'debug'
        );
        return null;
    }

    private async openNotebooksModalFromMenu(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        options: AiChatPlaywrightOptions,
        contextLabel: string
    ): Promise<void> {
        const attachBtn = await this.findAttachmentMenuButton(page, target, options);
        if (!attachBtn) {
            const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-notebooks-plus-not-found');
            throw new Error(`Attachment (+) button not found on ${target.name} (${contextLabel}). Update attachmentMenuButton in targets.yaml.${shot ? ` Screenshot: ${shot}` : ''}`);
        }
        options.onLog?.(`[debug] Clicking attachment menu button (${attachBtn.selector})`, 'debug');
        await attachBtn.locator.click();
        await page.waitForTimeout(350);

        const notebookItemSelectors = Array.from(new Set([
            ...(target.selectors.attachmentNotebooksItem || []),
            '.cdk-overlay-pane [role="menuitem"]:has-text("Notebooks")',
            '.cdk-overlay-pane [role="menuitem"]:has-text("NotebookLM")',
            '.cdk-overlay-pane [role="menuitem"]:has-text("Notebook")',
            '.cdk-overlay-pane button:has-text("Notebooks")',
            '.cdk-overlay-pane button:has-text("NotebookLM")'
        ]));

        let nbMenuMatch = await this.findFirstVisibleMatch(page, notebookItemSelectors, 900)
            || await this.findVisibleMenuItemByTexts(page, ['Notebooks', 'NotebookLM', 'Notebook'], 600);

        if (!nbMenuMatch) {
            const moreUploadsTexts = [
                "Plus d'importations",
                'Plus d’importations',
                'More uploads',
                'More imports',
                'More'
            ];
            const moreMatch = await this.findVisibleMenuItemByTexts(page, moreUploadsTexts, 1500);
            if (moreMatch) {
                options.onLog?.(`[debug] Opening submenu "${moreMatch.text}" for Notebooks...`, 'debug');
                const hoverFn = (moreMatch.locator as any).hover;
                if (typeof hoverFn === 'function') {
                    await hoverFn.call(moreMatch.locator).catch(() => {});
                    await page.waitForTimeout(350);
                }
                nbMenuMatch = await this.findFirstVisibleMatch(page, notebookItemSelectors, 1200)
                    || await this.findVisibleMenuItemByTexts(page, ['Notebooks', 'NotebookLM', 'Notebook'], 800);
                if (!nbMenuMatch) {
                    await moreMatch.locator.click().catch(() => {});
                    await page.waitForTimeout(350);
                    nbMenuMatch = await this.findFirstVisibleMatch(page, notebookItemSelectors, 1500)
                        || await this.findVisibleMenuItemByTexts(page, ['Notebooks', 'NotebookLM', 'Notebook'], 1000);
                }
            }
        }

        if (!nbMenuMatch) {
            const overlayText = await page.locator('.cdk-overlay-pane').first().innerText().catch(() => '');
            if (overlayText.trim()) {
                options.onLog?.(`[debug] Attachment menu overlay text: ${overlayText.replace(/\s+/g, ' ').trim().slice(0, 240)}`, 'debug');
            }
            await page.keyboard.press('Escape').catch(() => {});
            const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-notebooks-menu-not-found');
            throw new Error(`"Notebooks" item not found in attachment menu on ${target.name} (${contextLabel}).${shot ? ` Screenshot: ${shot}` : ''}`);
        }

        await nbMenuMatch.locator.click();
        const dialogSelectors = [
            'notebooks-dialog',
            '[data-test-id="notebook-list"]',
            '.cdk-overlay-pane [role="dialog"]',
            '.cdk-overlay-pane mat-dialog-container'
        ];
        let dialogLoc = await this.findFirstVisible(page, dialogSelectors, 1800);
        if (!dialogLoc && await nbMenuMatch.locator.isVisible().catch(() => false)) {
            const matchLabel = 'text' in nbMenuMatch ? nbMenuMatch.text : nbMenuMatch.selector;
            options.onLog?.(`[debug] Retrying click on "${matchLabel}" to open Notebooks dialog...`, 'debug');
            await nbMenuMatch.locator.click().catch(() => {});
            dialogLoc = await this.findFirstVisible(page, dialogSelectors, 3500);
        }
        if (!dialogLoc) {
            const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-notebooks-dialog-not-open');
            throw new Error(`"Notebooks" dialog did not open on ${target.name} (${contextLabel}).${shot ? ` Screenshot: ${shot}` : ''}`);
        }
        await this.waitForNotebooksModalItems(page, options, 8000);
    }

    private async readVisibleNotebookModalOptions(page: PlaywrightPageLike): Promise<{
        foundDialog: boolean;
        hasSpinner: boolean;
        options: Array<{
            idx: number;
            titleText: string;
            fullText: string;
            selected: boolean;
        }>;
    }> {
        return page.locator('body').evaluate((body: any): {
            foundDialog: boolean;
            hasSpinner: boolean;
            options: Array<{
                idx: number;
                titleText: string;
                fullText: string;
                selected: boolean;
            }>;
        } => {
            const doc = body?.ownerDocument;
            const win = doc?.defaultView;
            if (!doc || !win) {
                return { foundDialog: false, hasSpinner: false, options: [] };
            }
            const oldMarked: any[] = Array.from(doc.querySelectorAll('[data-vfe-nb-opt-idx]'));
            for (const el of oldMarked) {
                el.removeAttribute?.('data-vfe-nb-opt-idx');
            }
            const isElVisible = (el: any): boolean => {
                if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                const style = win.getComputedStyle(el);
                if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            };

            let dialog: any = doc.querySelector('notebooks-dialog');
            if (!dialog || !isElVisible(dialog)) {
                const overlays = Array.from(doc.querySelectorAll('.cdk-overlay-pane [role="dialog"], .cdk-overlay-pane mat-dialog-container, [role="dialog"], mat-dialog-container'))
                    .filter(isElVisible);
                dialog = overlays.find((el: any) =>
                    Boolean(el.querySelector?.('[data-test-id="notebook-list"], mat-list-option.notebook-item-container'))
                    || /add notebook|ajouter un notebook|\d+\s+sources?/i.test(String(el.innerText || ''))
                ) || overlays[overlays.length - 1] || null;
            }
            if (!dialog) {
                return { foundDialog: false, hasSpinner: false, options: [] };
            }

            const hasSpinner = Array.from(dialog.querySelectorAll('[role="progressbar"], mat-progress-spinner, mat-spinner, .loading-spinner, .spinner'))
                .some(isElVisible);

            let rawOptions: any[] = Array.from(
                dialog.querySelectorAll('mat-list-option.notebook-item-container, [data-test-id="notebook-list"] mat-list-option[role="option"], mat-list-option')
            ).filter(isElVisible);
            if (rawOptions.length === 0) {
                rawOptions = Array.from(
                    dialog.querySelectorAll('[role="option"], [role="checkbox"], [role="listitem"], button[aria-pressed]')
                ).filter((el: any) => {
                    if (!isElVisible(el)) return false;
                    const txt = String(el.innerText || '').trim();
                    return Boolean(txt) && !/^(cancel|annuler|add|ajouter|\d+\s+selected|\d+\s+s[eé]lectionn[eé]s?)$/i.test(txt);
                });
            }

            const options = rawOptions.map((opt: any, idx: number) => {
                opt.setAttribute?.('data-vfe-nb-opt-idx', String(idx));
                const titleEl = opt.querySelector?.('[data-test-id="notebook-item-title"], .notebook-item-title');
                const rawText = String(opt.innerText || opt.textContent || '');
                const firstLine = rawText.split(/\r?\n/).map((s: string) => s.trim()).find(Boolean) || '';
                const titleText = String(titleEl?.textContent || firstLine).replace(/\s+/g, ' ').trim();
                const fullText = rawText.replace(/\s+/g, ' ').trim();
                const checkbox = opt.querySelector?.('input[type="checkbox"]');
                const selected = opt.getAttribute?.('aria-selected') === 'true'
                    || opt.getAttribute?.('aria-checked') === 'true'
                    || opt.getAttribute?.('aria-pressed') === 'true'
                    || Boolean(checkbox?.checked);
                return { idx, titleText, fullText, selected };
            });

            return { foundDialog: true, hasSpinner, options };
        }).catch(() => ({ foundDialog: false, hasSpinner: false, options: [] }));
    }

    private async waitForNotebooksModalItems(
        page: PlaywrightPageLike,
        options: AiChatPlaywrightOptions,
        timeoutMs = 8000
    ): Promise<void> {
        const startedAt = Date.now();
        const deadline = startedAt + timeoutMs;
        let idleEmptySince = 0;
        while (Date.now() < deadline) {
            this.throwIfAborted(options.signal);
            const state = await this.readVisibleNotebookModalOptions(page);
            if (state.options.length > 0) {
                await page.waitForTimeout(200);
                options.onLog?.(`[debug] Notebooks modal ready (${state.options.length} visible option(s), ${Date.now() - startedAt}ms).`, 'debug');
                return;
            }
            if (state.foundDialog && !state.hasSpinner) {
                if (!idleEmptySince) {
                    idleEmptySince = Date.now();
                } else if (Date.now() - idleEmptySince >= 2500) {
                    break;
                }
            } else {
                idleEmptySince = 0;
            }
            await page.waitForTimeout(200);
        }
    }

    private async attachNotebooksInModal(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        notebooks: AiChatNotebookItem[],
        options: AiChatPlaywrightOptions
    ): Promise<void> {
        if (!notebooks || notebooks.length === 0) {
            return;
        }
        options.onLog?.(`[3/5] Attaching ${notebooks.length} notebook(s) via + -> Notebooks...`, 'info');
        await this.openNotebooksModalFromMenu(page, target, options, 'attaching notebooks');

        const matchedIds: string[] = [];
        const remaining = [...notebooks];
        const seenSampleTitles = new Set<string>();
        let lastDialogFound = false;
        let lastVisibleCount = 0;
        let emptyWaits = 0;
        let stagnantScrolls = 0;
        const containerSelectors = Array.from(new Set([
            'notebooks-dialog',
            ...(target.selectors.notebookModalContainer || []),
            '.cdk-overlay-pane [role="dialog"]',
            '.cdk-overlay-pane mat-dialog-container',
            '.cdk-overlay-pane'
        ]));
        const itemSelectors = Array.from(new Set([
            'mat-list-option.notebook-item-container',
            '[data-test-id="notebook-list"] mat-list-option[role="option"]',
            ...(target.selectors.notebookModalItem || []),
            '[role="option"]',
            '[role="checkbox"]',
            '[role="listitem"]',
            'button[aria-pressed]',
            'mat-list-option'
        ]));

        for (let pass = 0; pass < 30 && remaining.length > 0; pass++) {
            this.throwIfAborted(options.signal);
            const snapshot = await this.readVisibleNotebookModalOptions(page);
            lastDialogFound = snapshot.foundDialog;
            lastVisibleCount = snapshot.options.length;
            for (const opt of snapshot.options) {
                if (opt.titleText && seenSampleTitles.size < 10) {
                    seenSampleTitles.add(opt.titleText);
                }
            }

            for (let idx = remaining.length - 1; idx >= 0; idx--) {
                const nb = remaining[idx];
                const matchTexts = Array.from(new Set([
                    nb.title,
                    ...(nb.matchTexts || [])
                ].map((s) => String(s || '').trim()).filter(Boolean)));
                const wantedKeys = Array.from(new Set(
                    matchTexts.map((s) => this.normalizeNotebookTitleKey(s)).filter(Boolean)
                ));

                let clicked = false;
                const domMatch = snapshot.options.find((opt) => {
                    const titleKey = this.normalizeNotebookTitleKey(opt.titleText);
                    const fullKey = this.normalizeNotebookTitleKey(opt.fullText);
                    if (titleKey && wantedKeys.includes(titleKey)) {
                        return true;
                    }
                    if (titleKey && /(\.{3}|…)$/.test(titleKey)) {
                        const prefix = titleKey.replace(/(?:\.{3}|…)$/, '').trim();
                        if (prefix.length >= 6 && wantedKeys.some((wk) => wk.startsWith(prefix))) {
                            return true;
                        }
                    }
                    return wantedKeys.some((wk) => {
                        if (/(\.{3}|…)$/.test(wk)) {
                            const wPrefix = wk.replace(/(?:\.{3}|…)$/, '').trim();
                            return wPrefix.length >= 6 && titleKey.startsWith(wPrefix);
                        }
                        return wk.length >= 4 && fullKey.includes(wk);
                    });
                });

                if (domMatch) {
                    if (domMatch.selected) {
                        clicked = true;
                        options.onLog?.(`[debug] Notebook already selected in modal: "${nb.title}"`, 'debug');
                    } else {
                        const optLoc = page.locator(`[data-vfe-nb-opt-idx="${domMatch.idx}"]`).first();
                        if (await optLoc.isVisible().catch(() => false)) {
                            await optLoc.evaluate((el: any) => {
                                el?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
                            }).catch(() => {});
                            await optLoc.click();
                            await page.waitForTimeout(180);
                            clicked = true;
                        }
                    }
                }

                if (!clicked) {
                    for (const text of matchTexts) {
                        const safe = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                        const selectors = [
                            ...itemSelectors.map((base) => `notebooks-dialog ${base}:has-text("${safe}")`),
                            ...itemSelectors.map((base) => `.cdk-overlay-pane ${base}:has-text("${safe}")`),
                            `notebooks-dialog button:has-text("${safe}")`,
                            `.cdk-overlay-pane button:has-text("${safe}")`
                        ];
                        for (const sel of selectors) {
                            try {
                                const loc = page.locator(sel).first();
                                if (await loc.isVisible()) {
                                    await loc.click();
                                    await page.waitForTimeout(180);
                                    clicked = true;
                                    break;
                                }
                            } catch {
                                // try next selector
                            }
                        }
                        if (clicked) {
                            break;
                        }
                    }
                }
                if (clicked) {
                    matchedIds.push(nb.id);
                    remaining.splice(idx, 1);
                    options.onLog?.(`[debug] Selected notebook in modal: "${nb.title}"`, 'debug');
                }
            }
            if (remaining.length === 0) {
                break;
            }
            if (snapshot.hasSpinner || snapshot.options.length === 0) {
                emptyWaits++;
                if (emptyWaits <= 8) {
                    await page.waitForTimeout(450);
                    continue;
                }
                break;
            }
            emptyWaits = 0;
            const dialogMatch = await this.findFirstVisibleMatch(page, containerSelectors, 500);
            const scrollTarget = dialogMatch ? dialogMatch.locator : page.locator('body');
            const scrolled = await scrollTarget.evaluate((root: any): boolean => {
                const doc = root?.ownerDocument;
                const win = doc?.defaultView;
                if (!doc || !win) return false;
                const isElVisible = (el: any): boolean => {
                    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                    const style = win.getComputedStyle(el);
                    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                    const rect = el.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0;
                };
                const isBody = String(root?.tagName || '').toLowerCase() === 'body';
                let dialog: any = isBody ? null : root;
                if (!dialog) {
                    dialog = doc.querySelector('notebooks-dialog');
                }
                if (!dialog) {
                    const overlays = Array.from(doc.querySelectorAll('.cdk-overlay-pane, [role="dialog"], mat-dialog-container')).filter(isElVisible);
                    dialog = overlays.find((el: any) => /add notebook|ajouter un notebook|\d+\s+sources?/i.test(String(el.innerText || ''))) || overlays[overlays.length - 1];
                }
                if (!dialog) return false;
                const scrollCandidates = [dialog.querySelector('infinite-scroller, .mat-mdc-dialog-content'), dialog, ...Array.from(dialog.querySelectorAll('*'))].filter((el: any) => {
                    if (!isElVisible(el)) return false;
                    const style = win.getComputedStyle(el);
                    const ov = style?.overflowY || '';
                    return (ov === 'auto' || ov === 'scroll' || ov === 'overlay') && el.scrollHeight > el.clientHeight + 8;
                });
                const scroller: any = scrollCandidates.sort((a: any, b: any) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];
                if (scroller && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4) {
                    const beforeTop = scroller.scrollTop;
                    scroller.scrollTop = Math.min(scroller.scrollHeight, beforeTop + Math.max(180, Math.floor(scroller.clientHeight * 0.72)));
                    if (typeof win.Event === 'function') {
                        scroller.dispatchEvent(new win.Event('scroll', { bubbles: true }));
                    }
                    return scroller.scrollTop > beforeTop + 1;
                }
                return false;
            }).catch(() => false);
            if (!scrolled) {
                stagnantScrolls++;
                if (stagnantScrolls < 2) {
                    await page.waitForTimeout(450);
                    continue;
                }
                break;
            }
            stagnantScrolls = 0;
            await page.waitForTimeout(240);
        }

        const unmatchedTitles = remaining.map((nb) => nb.title);
        if (unmatchedTitles.length > 0) {
            options.onLog?.(
                `[debug] Notebooks modal diagnostic: dialogFound=${lastDialogFound}, visibleOptions=${lastVisibleCount}, sample=[${Array.from(seenSampleTitles).slice(0, 8).join(' | ')}]`,
                'debug'
            );
            const cancelSelectors = target.selectors.notebookModalCancelButton?.length
                ? target.selectors.notebookModalCancelButton
                : ['button:has-text("Cancel")', 'button:has-text("Annuler")'];
            const cancelBtn = await this.findFirstVisibleMatch(page, cancelSelectors, 800);
            if (cancelBtn) {
                await cancelBtn.locator.click().catch(() => {});
            } else {
                await page.keyboard.press('Escape').catch(() => {});
            }
            throw new Error(
                `Notebook attachment guard: matched ${matchedIds.length}/${notebooks.length} notebook(s). Missing: ${unmatchedTitles.join(', ')}. Aborted send to prevent incomplete context.`
            );
        }

        const selectedCountText = await page.locator('notebooks-dialog, .cdk-overlay-pane [role="dialog"], .cdk-overlay-pane').first().innerText().catch(() => '');
        const countMatch = selectedCountText.match(/(\d+)\s+(?:selected|s[eé]lectionn[eé]s?)/i);
        if (countMatch) {
            const reported = Number(countMatch[1]);
            if (Number.isFinite(reported) && reported < notebooks.length) {
                await page.keyboard.press('Escape').catch(() => {});
                throw new Error(
                    `Notebook attachment guard: Gemini modal reports ${reported} selected instead of ${notebooks.length}. Aborted send.`
                );
            }
        }

        const addSelectors = Array.from(new Set([
            'notebooks-dialog #add-button',
            ...(target.selectors.notebookModalAddButton || []),
            'button:has-text("Add")',
            'button:has-text("Ajouter")'
        ]));
        const addBtn = await this.findFirstVisibleMatch(page, addSelectors, 2000);
        if (!addBtn) {
            await page.keyboard.press('Escape').catch(() => {});
            throw new Error(`"Add" button not found in Notebooks modal on ${target.name}.`);
        }
        await addBtn.locator.click();
        const settleDeadline = Date.now() + 2500;
        while (Date.now() < settleDeadline) {
            const stillOpen = await addBtn.locator.isVisible().catch(() => false);
            if (!stillOpen) break;
            await page.waitForTimeout(150);
        }
        await page.waitForTimeout(250);
        options.onLog?.(`[3/5] Attached ${matchedIds.length} notebook(s) to composer.`, 'success');
    }

    private async attachFilesViaMenu(
        page: PlaywrightPageLike,
        target: AiChatTargetConfig,
        filePaths: string[],
        options: AiChatPlaywrightOptions
    ): Promise<void> {
        if (!filePaths || filePaths.length === 0) {
            return;
        }
        options.onLog?.(`[3/5] Attaching ${filePaths.length} external file(s) via + -> Files...`, 'info');
        const attachBtn = await this.findAttachmentMenuButton(page, target, options);
        if (!attachBtn) {
            throw new Error(`Attachment (+) button not found on ${target.name} while attaching files.`);
        }
        await attachBtn.locator.click();
        await page.waitForTimeout(350);

        const fileItemSelectors = target.selectors.attachmentFilesItem?.length
            ? target.selectors.attachmentFilesItem
            : [
                '.cdk-overlay-pane [role="menuitem"]:has-text("Files")',
                '.cdk-overlay-pane [role="menuitem"]:has-text("Fichiers")',
                '.cdk-overlay-pane button:has-text("Files")',
                '.cdk-overlay-pane button:has-text("Fichiers")'
            ];
        const filesMatch = await this.findFirstVisibleMatch(page, fileItemSelectors, 2000)
            || await this.findVisibleMenuItemByTexts(page, ['Files', 'Upload files', 'Fichiers', 'Importer des fichiers'], 1500);
        if (!filesMatch) {
            await page.keyboard.press('Escape').catch(() => {});
            throw new Error(`"Files" menu item not found on ${target.name} while attaching files.`);
        }

        const anyPage = page as any;
        if (typeof anyPage.waitForEvent === 'function') {
            const [chooser] = await Promise.all([
                anyPage.waitForEvent('filechooser', { timeout: 6000 }),
                filesMatch.locator.click()
            ]);
            await chooser.setFiles(filePaths);
        } else {
            await filesMatch.locator.click();
            const fileInput = page.locator('input[type="file"]').first();
            if (typeof (fileInput as any).setInputFiles === 'function') {
                await (fileInput as any).setInputFiles(filePaths);
            } else {
                throw new Error('Playwright filechooser / setInputFiles API is not available on this page adapter.');
            }
        }
        const expectedNames = filePaths.map((fp) => path.basename(fp).toLowerCase()).filter(Boolean);
        const uploadDeadline = Date.now() + 4000;
        await page.waitForTimeout(300);
        while (Date.now() < uploadDeadline) {
            const settled = await page.locator('body').evaluate((body: any): { text: string; busy: boolean } => {
                const composer = body?.querySelector?.('input-area-v2, .input-area-container, form') || body;
                const text = String(composer?.innerText || '').toLowerCase();
                const busy = Boolean(composer?.querySelector?.('[role="progressbar"], mat-progress-spinner, mat-spinner'));
                return { text, busy };
            }).catch(() => ({ text: '', busy: false }));
            const anyNameVisible = expectedNames.some((name) => settled.text.includes(name));
            if (!settled.busy && anyNameVisible) {
                break;
            }
            if (!settled.busy && Date.now() > uploadDeadline - 2500) {
                break;
            }
            await page.waitForTimeout(200);
        }
        options.onLog?.(`[3/5] Uploaded ${filePaths.length} external file(s) to composer.`, 'success');
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        assembledPrompt: string,
        options: AiChatPlaywrightOptions,
        _authRetry = false
    ): Promise<AiChatPlaywrightRunResult> {
        const startedAt = Date.now();
        const controller = new AbortController();
        this.activeController = controller;
        const combinedSignal = options.signal || controller.signal;

        options.onProgress?.({ step: 1, total: 5, label: 'Chrome session', detail: 'Acquiring warm persistent Chrome tab', state: 'running' });
        options.onLog?.(`[1/5] Acquiring warm Chrome tab for ${target.name} (${options.headless ? 'headless' : 'visible'})...`);
        const page = await this.browserDaemon.getOrCreatePage(`ai-chat:${target.id}`, {
            profileDir: options.profileDir,
            headless: options.headless,
            idleTimeoutMs: options.idleTimeoutMs
        });
        let trace: Awaited<ReturnType<AiChatPlaywrightService['traceGeminiReply']>> | undefined;

        try {
            const currentUrl = page.url();
            const shouldOpenExplicitUrl = Boolean(request.sessionUrl && !request.newSession && currentUrl !== request.sessionUrl);
            const isOnTarget = currentUrl.startsWith(new URL(target.baseUrl).origin);

            options.onProgress?.({ step: 2, total: 5, label: 'Open & authenticate', detail: target.name, state: 'running' });
            if (request.newSession) {
                options.onStatus?.(`Starting new ${target.name} chat session...`);
                const newChatBtn = isOnTarget ? await this.findVisibleNow(page, target.selectors.newChatButton) : null;
                if (newChatBtn) {
                    options.onLog?.(`[2/5] Clicking new chat button (${newChatBtn.selector})`, 'info');
                    await newChatBtn.locator.click();
                    await page.waitForTimeout(600);
                } else {
                    options.onLog?.(`[2/5] Opening new chat session: ${target.newChatUrl || target.baseUrl}`, 'info');
                    await page.goto(target.newChatUrl || target.baseUrl, { waitUntil: 'domcontentloaded' });
                }
            } else if (shouldOpenExplicitUrl && request.sessionUrl) {
                options.onStatus?.(`Opening saved ${target.name} session...`);
                options.onLog?.(`[2/5] Opening saved session: ${request.sessionUrl}`);
                await page.goto(request.sessionUrl, { waitUntil: 'domcontentloaded' });
            } else if (!isOnTarget) {
                options.onStatus?.(`Opening ${target.name}...`);
                options.onLog?.(`[2/5] Navigating to ${target.baseUrl}`);
                await page.goto(target.baseUrl, { waitUntil: 'domcontentloaded' });
            } else {
                options.onLog?.(`[2/5] Reusing active ${target.name} session (${currentUrl})`);
            }

            const inputLocator = await this.waitForAuthAndReady(page, target, target.selectors.input, {
                ...options,
                signal: combinedSignal
            });

            await this.selectModelAndLevel(
                page,
                target,
                options.targetModelsConfig,
                options.selectedModelOption,
                options
            );

            if (options.notebooksToAttach && options.notebooksToAttach.length > 0) {
                await this.attachNotebooksInModal(page, target, options.notebooksToAttach, options);
            }
            if (options.filesToAttach && options.filesToAttach.length > 0) {
                await this.attachFilesViaMenu(page, target, options.filesToAttach, options);
            }

            const beforeCount = await this.countResponses(page, target.selectors.responseContainer);
            const beforeText = beforeCount > 0
                ? await this.extractLatestResponseMarkdown(page, target.selectors.responseContainer)
                : '';
            options.onLog?.(`[debug] Before send: responseCount=${beforeCount}, latestChars=${beforeText.length}`, 'debug');

            options.onProgress?.({ step: 3, total: 5, label: 'Inject & send prompt', detail: `${assembledPrompt.length} chars`, state: 'running' });
            options.onStatus?.(`Injecting prompt into ${target.name}...`);
            options.onLog?.(`[3/5] Injecting prompt (${assembledPrompt.length} chars) into ${target.name}...`, 'info');
            await inputLocator.click();
            const tagName = await inputLocator.evaluate((el: any): string => String(el?.tagName || '').toLowerCase());
            if (tagName === 'textarea' || tagName === 'input') {
                await inputLocator.fill(assembledPrompt);
            } else {
                await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
                await page.keyboard.press('Backspace');
                await page.keyboard.insertText(assembledPrompt);
                const insertedLen = await this.getElementTextLength(inputLocator);
                options.onLog?.(`[debug] Input length after insertText: ${insertedLen}`, 'debug');
                if (insertedLen === 0) {
                    options.onLog?.('insertText did not populate editor; retrying with fill()...', 'warn');
                    await inputLocator.fill(assembledPrompt);
                }
            }

            await page.waitForTimeout(500);
            if (new URL(target.baseUrl).hostname === 'gemini.google.com') {
                const picker = await this.findVisibleNow(page, options.targetModelsConfig?.pickerSelectors ?? []);
                const label = (await picker?.locator?.innerText().catch(() => ''))?.replace(/\s+/g, ' ').trim() || 'unknown';
                options.onLog?.(`[gemini] Sending from ${page.url()} with model "${label}"`, 'debug');
                trace = await this.traceGeminiReply(page, options.onLog);
            }
            const sendMatch = await this.findFirstVisibleMatch(
                page,
                target.selectors.sendButton,
                2000,
                /feedback|commentaire/i
            );
            if (sendMatch && await sendMatch.locator.isEnabled()) {
                options.onLog?.(`[debug] Clicking send button (${sendMatch.selector})`, 'debug');
                await sendMatch.locator.click();
            } else {
                options.onLog?.('[debug] No enabled send button matched; pressing Enter (and Ctrl/Meta+Enter fallback)', 'debug');
                await page.keyboard.press('Enter');
                await page.waitForTimeout(250);
                const afterEnterLen = await this.getElementTextLength(inputLocator);
                if (afterEnterLen >= Math.min(10, assembledPrompt.trim().length)) {
                    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
                }
            }

            await page.waitForTimeout(350);
            const remainingLen = await this.getElementTextLength(inputLocator);
            if (remainingLen >= Math.min(10, assembledPrompt.trim().length)) {
                options.onLog?.(`Prompt still in input box (${remainingLen} chars); trying final submit click/Enter fallback...`, 'warn');
                const visibleLabels = await page.locator('button[aria-label]').evaluate((els: any): string => {
                    const list = Array.isArray(els) ? els : [els];
                    return list
                        .map((el: any) => el?.getAttribute?.('aria-label') || '')
                        .filter(Boolean)
                        .slice(0, 20)
                        .join(' | ');
                }).catch(() => '');
                if (visibleLabels) {
                    options.onLog?.(`[debug] Visible button aria-labels: ${visibleLabels}`, 'debug');
                }
                await inputLocator.click();
                await page.keyboard.press('Enter');
            }

            options.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: 'Waiting for LLM...', state: 'running' });
            options.onStatus?.(`Waiting for ${target.name} response...`);
            options.onLog?.(`[4/5] Prompt sent. Waiting for ${target.name} response...`, 'info');
            let lastLoggedLen = 0;
            const pollStartedAt = Date.now();
            let lastHeartbeatAt = pollStartedAt;
            const effectiveResponseTimeoutMs = (options.responseTimeoutMs && options.responseTimeoutMs > 0)
                ? options.responseTimeoutMs
                : target.timing.responseTimeoutMs;
            const deadline = pollStartedAt + effectiveResponseTimeoutMs;
            // High-reasoning models can think past the user timeout; the cap guards against a stuck stop button.
            const generatingDeadline = pollStartedAt + Math.max(effectiveResponseTimeoutMs, target.timing.responseTimeoutMs);
            let isGenerating = false;
            // Only reached while the stop button stays visible: keep it long, a thinking or tool pause can last many seconds.
            const forceStableMs = Math.max(target.timing.stabilityMs * 2.5, 30000);
            let latestText = '';
            let lastChangeAt = pollStartedAt;
            let sawNewContent = false;
            let lastStatusLine = '';
            let sawThinkingOverlay = false;
            let stallReason: string | undefined;
            const isGemini = new URL(target.baseUrl).hostname === 'gemini.google.com';

            while (Date.now() < (isGenerating ? generatingDeadline : deadline)) {
                this.throwIfAborted(combinedSignal);
                const currentCount = await this.countResponses(page, target.selectors.responseContainer);
                const currentText = await this.extractLatestResponseMarkdown(page, target.selectors.responseContainer);

                if (isGemini) {
                    const overlay = page.locator('thinking-overlay [data-test-id="thinking-overlay-content"]:visible');
                    const count = await overlay.count();
                    if (count > 0) {
                        const statusLine = (await overlay.nth(count - 1).innerText({ timeout: 250 }).catch((err: unknown) => {
                            options.onLog?.(`[debug] Gemini status disappeared before it could be read: ${err instanceof Error ? err.message : String(err)}`, 'debug');
                            return '';
                        })).replace(/\s+/g, ' ').trim();
                        if (statusLine && statusLine !== lastStatusLine) {
                            sawThinkingOverlay = true;
                            lastStatusLine = statusLine;
                            const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
                            options.onStatus?.(statusLine);
                            options.onProgress?.({ step: 4, total: 5, label: 'Thinking / searching', detail: statusLine, state: 'running' });
                            options.onLog?.(`[4/5] Gemini status (${elapsedSec}s): ${statusLine}`, 'info');
                        }
                    }
                }

                if (currentCount > beforeCount || (currentText && currentText !== beforeText)) {
                    sawNewContent = true;
                }

                if (sawNewContent && currentText !== latestText) {
                    latestText = currentText;
                    lastChangeAt = Date.now();
                    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
                    options.onStatus?.(`Streaming response (${latestText.length} chars, ${elapsedSec}s)...`);
                    options.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${latestText.length} chars (${elapsedSec}s)`, state: 'running' });
                    options.onStreamChunk?.(latestText);
                    if (latestText.length - lastLoggedLen >= 400 || lastLoggedLen === 0) {
                        lastLoggedLen = latestText.length;
                        options.onLog?.(`[4/5] Streaming... ${latestText.length} chars (${elapsedSec}s)`, 'std');
                    }
                }

                const stopMatch = await this.findVisibleNow(page, target.selectors.stopButton);
                isGenerating = Boolean(stopMatch);
                const now = Date.now();
                const stableForMs = now - lastChangeAt;

                if (now - lastHeartbeatAt >= 3000) {
                    lastHeartbeatAt = now;
                    const elapsedSec = Math.round((now - startedAt) / 1000);
                    if (!sawNewContent && isGenerating && !sawThinkingOverlay) {
                        options.onStatus?.(`Gemini is thinking / searching (${elapsedSec}s)...`);
                        options.onProgress?.({ step: 4, total: 5, label: 'Thinking / searching', detail: `${elapsedSec}s`, state: 'running' });
                    }
                    options.onLog?.(
                        `[debug] poll: responses=${currentCount} (before=${beforeCount}), chars=${currentText.length}, stop=${stopMatch ? stopMatch.selector : 'none'}, elapsed=${elapsedSec}s${trace ? `, ${trace.state()}` : ''}`,
                        'debug'
                    );
                    if (!latestText && !sawThinkingOverlay) {
                        const statusLine = await this.readLatestResponseStatus(page, target.selectors.responseContainer);
                        if (statusLine && statusLine !== lastStatusLine) {
                            lastStatusLine = statusLine;
                            options.onLog?.(`[4/5] Gemini status (${elapsedSec}s): ${statusLine}`, 'info');
                        }
                    }
                }

                if (sawNewContent && !isGenerating && latestText.length > 0 && stableForMs >= target.timing.stabilityMs) {
                    break;
                }
                if (sawNewContent && latestText.length > 0 && stableForMs >= forceStableMs) {
                    options.onLog?.(
                        `Stop selector "${stopMatch?.selector || 'unknown'}" remained visible after response stabilized for ${(stableForMs / 1000).toFixed(1)}s; finalizing capture.`,
                        'warn'
                    );
                    break;
                }
                stallReason = trace?.stalled();
                if (stallReason) {
                    options.onLog?.(`Gemini reply stalled: ${stallReason}. Stopping it.`, 'warn');
                    await stopMatch?.locator.click().catch((err: unknown) => {
                        options.onLog?.(`[debug] Could not click stop: ${err instanceof Error ? err.message : String(err)}`, 'debug');
                    });
                    break;
                }
                const modelResponseCount = await page.locator('model-response').count().catch(() => 0);
                const isThinkingOrSearching = modelResponseCount > beforeCount;
                const nonStartTimeoutMs = Math.min(isThinkingOrSearching ? 120000 : 45000, effectiveResponseTimeoutMs);
                if (!sawNewContent && !isGenerating && (now - pollStartedAt) >= nonStartTimeoutMs) {
                    options.onLog?.(
                        `No response started after ${Math.round(nonStartTimeoutMs / 1000)}s (no stop button, no new response). Check targets.yaml selectors and submission state.`,
                        'warn'
                    );
                    const domHint = await page.locator('body').evaluate((body: any): string => {
                        const candidates = Array.from(body.querySelectorAll('model-response, message-content, [data-message-author-role], .response-container, .markdown, main article, main section'))
                            .slice(-5)
                            .map((el: any) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).trim().split(/\s+/).slice(0, 2).join('.') : ''}`);
                        return `url=${body.ownerDocument?.location?.href || ''}, bodyChars=${(body.innerText || '').length}, candidates=[${candidates.join(', ')}]`;
                    }).catch(() => 'dom-inspect-failed');
                    options.onLog?.(`[debug] DOM snapshot: ${domHint}`, 'debug');
                    break;
                }
                await page.waitForTimeout(250);
            }

            if (!latestText) {
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-empty-response');
                const network = trace ? ` Network: ${trace.state()}.` : '';
                const stall = stallReason ? ` Stalled: ${stallReason}. Send again or pick a faster model.` : '';
                throw new Error(`No response captured from ${target.name}.${stall}${network}${shot ? ` Screenshot: ${shot}` : ''}`);
            }

            options.onProgress?.({ step: 5, total: 5, label: 'Parse response', detail: `${latestText.length} chars`, state: 'running' });
            const sessionUrl = page.url();
            const sessionName = await this.readSessionTitle(page, target, request.sessionName);
            const prevTurns = request.newSession ? 0 : (this.sessionTurnCounts.get(sessionUrl) || 0);
            const turnCount = prevTurns + 1;
            this.sessionTurnCounts.set(sessionUrl, turnCount);

            const parsed = parseAiChatResponse(latestText);
            options.onLog?.(`[5/5] Captured ${latestText.length} chars (kind=${parsed.responseKind}, files=${parsed.affectedFiles.length}).`);
            options.onProgress?.({ step: 5, total: 5, label: 'Completed', detail: `${((Date.now() - startedAt) / 1000).toFixed(1)}s`, state: 'done' });
            return {
                targetId: target.id,
                targetName: target.name,
                sessionUrl,
                sessionName,
                turnCount,
                rawResponse: latestText,
                parsed,
                durationMs: Date.now() - startedAt
            };
        } catch (err: unknown) {
            const code = (err as { code?: string } | null)?.code;
            if (code === 'AUTH_REQUIRED' && options.headless && !_authRetry) {
                await this.browserDaemon.dispose();
                return this.sendPrompt(
                    target,
                    { ...request, headless: false },
                    assembledPrompt,
                    { ...options, headless: false },
                    true
                );
            }
            const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-error');
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`${msg}${shot && !msg.includes('Screenshot:') ? ` (Debug screenshot: ${shot})` : ''}`);
        } finally {
            trace?.dispose();
            if (this.activeController === controller) {
                this.activeController = undefined;
            }
        }
    }

    // Gemini produces a reply with one StreamGenerate call; its fate tells a capture problem from a server stall.
    private async traceGeminiReply(
        page: PlaywrightPageLike,
        log: AiChatPlaywrightOptions['onLog']
    ): Promise<{ state: () => string; stalled: () => string | undefined; dispose: () => void }> {
        // Playwright's page events carry no chunk sizes, so stall detection needs CDP.
        let streamId = '';
        let lastByteAt = 0;
        let lastContentAt = 0;
        let cdp: any;
        try {
            cdp = await (page as any).context().newCDPSession(page);
            await cdp.send('Network.enable');
            cdp.on('Network.requestWillBeSent', (event: any) => {
                if (event.request.url.includes('/StreamGenerate')) {
                    streamId = event.requestId;
                    lastByteAt = lastContentAt = Date.now();
                }
            });
            cdp.on('Network.dataReceived', (event: any) => {
                if (event.requestId !== streamId) return;
                lastByteAt = Date.now();
                if (event.dataLength > GEMINI_KEEP_ALIVE_MAX_BYTES) lastContentAt = lastByteAt;
            });
            const end = (event: any) => {
                if (event.requestId === streamId) streamId = '';
            };
            cdp.on('Network.loadingFinished', end);
            cdp.on('Network.loadingFailed', end);
        } catch (err: unknown) {
            log?.(`[debug] Gemini stall detection unavailable: ${err instanceof Error ? err.message : String(err)}`, 'debug');
        }
        const stalled = (): string | undefined => {
            if (!streamId) return undefined;
            if (Date.now() - lastByteAt >= GEMINI_SILENT_STALL_MS) {
                return `no data for ${GEMINI_SILENT_STALL_MS / 1000}s`;
            }
            if (Date.now() - lastContentAt >= GEMINI_NO_CONTENT_STALL_MS) {
                return `only keep-alives for ${GEMINI_NO_CONTENT_STALL_MS / 1000}s`;
            }
            return undefined;
        };
        const events = page as unknown as {
            on?: (event: string, listener: (arg: any) => void) => void;
            off?: (event: string, listener: (arg: any) => void) => void;
        };
        const startedAt = Date.now();
        const elapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
        let state = 'StreamGenerate not sent';
        const note = (request: any, next: string) => {
            if (!String(request.url()).includes('/StreamGenerate')) {
                return;
            }
            state = `StreamGenerate ${next} at ${elapsed()}`;
            log?.(`[gemini] ${state}`, 'debug');
        };
        const listeners: Record<string, (arg: any) => void> = {
            request: (request) => note(request, 'sent'),
            response: (response) => note(response.request(), `answered HTTP ${response.status()}, still streaming`),
            requestfinished: (request) => note(request, 'completed'),
            requestfailed: (request) => note(request, `failed (${request.failure()?.errorText})`),
            pageerror: (error) => log?.(`[gemini] page error: ${String(error?.message).slice(0, 200)}`, 'debug')
        };
        Object.entries(listeners).forEach(([event, listener]) => events.on?.(event, listener));
        return {
            state: () => state,
            stalled,
            dispose: () => {
                Object.entries(listeners).forEach(([event, listener]) => events.off?.(event, listener));
                void cdp?.detach().catch(() => {});
            }
        };
    }

    private async readFieldValue(page: PlaywrightPageLike, selectors: string[]): Promise<string> {
        for (const selector of selectors) {
            try {
                const loc = page.locator(selector).first();
                if (!(await loc.isVisible())) {
                    continue;
                }
                const value = await loc.evaluate((el: any): string => {
                    const tag = String(el?.tagName || '').toLowerCase();
                    if (tag === 'input' || tag === 'textarea') {
                        return String(el?.value || '');
                    }
                    return String(el?.innerText || el?.textContent || '');
                });
                if (value.trim()) {
                    return value.replace(/\r\n/g, '\n').trim();
                }
            } catch {
                // try next selector
            }
        }
        return '';
    }

    private slugifyModelPart(value: string): string {
        const normalized = String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return normalized || 'option';
    }

    private async readVisibleOverlayPanes(page: PlaywrightPageLike): Promise<string[][][]> {
        return page.locator('body').evaluate((body: any): string[][][] => {
            const doc = body?.ownerDocument;
            const win = doc?.defaultView;
            if (!doc || !win) {
                return [];
            }
            const isElVisible = (el: any): boolean => {
                if (!el || typeof el.getBoundingClientRect !== 'function') {
                    return false;
                }
                const style = win.getComputedStyle(el);
                if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                    return false;
                }
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            };
            const extractCleanLines = (root: any): string[] => {
                const chunks: string[] = [];
                const walk = (node: any): void => {
                    if (!node) return;
                    if (node.nodeType === 3) {
                        chunks.push(node.textContent || '');
                        return;
                    }
                    if (node.nodeType !== 1) return;
                    const tag = String(node.tagName || '').toLowerCase();
                    if (tag === 'mat-icon' || tag === 'svg' || tag === 'script' || tag === 'style') {
                        return;
                    }
                    if (node.getAttribute?.('aria-hidden') === 'true') {
                        return;
                    }
                    if (tag === 'br') {
                        chunks.push('\n');
                        return;
                    }
                    const isBlock = /^(div|p|span|li|h[1-6])$/.test(tag);
                    const children = node.childNodes ? Array.from(node.childNodes) : [];
                    for (const child of children) {
                        walk(child);
                    }
                    if (isBlock) {
                        chunks.push('\n');
                    }
                };
                walk(root);
                const badgeRe = /^(nouveau|new|beta|exp[eé]rimental|check|done|arrow_right|chevron_right|keyboard_arrow_right|expand_more|expand_less)$/i;
                return chunks
                    .join('')
                    .split('\n')
                    .map((s) => s.replace(/\s+/g, ' ').trim())
                    .filter((s) => s.length > 0 && !badgeRe.test(s));
            };
            let panes = Array.from(doc.querySelectorAll('.cdk-overlay-pane')).filter(isElVisible);
            if (panes.length === 0) {
                panes = Array.from(doc.querySelectorAll('[role="menu"], [role="listbox"]')).filter(isElVisible);
            }
            const result: string[][][] = [];
            for (const pane of panes) {
                const candidates = Array.from((pane as any).querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], .mat-mdc-menu-item, mat-button-toggle, button'))
                    .filter(isElVisible);
                const itemSet = new Set(candidates);
                const items: string[][] = [];
                const seenKeys = new Set<string>();
                for (const el of candidates) {
                    let hasParentItem = false;
                    let cur = (el as any).parentElement;
                    while (cur && cur !== pane) {
                        if (itemSet.has(cur)) {
                            hasParentItem = true;
                            break;
                        }
                        cur = cur.parentElement;
                    }
                    if (hasParentItem) {
                        continue;
                    }
                    const lines = extractCleanLines(el);
                    if (lines.length === 0) {
                        continue;
                    }
                    const key = lines.join('|').toLowerCase();
                    if (!seenKeys.has(key)) {
                        seenKeys.add(key);
                        items.push(lines);
                    }
                }
                if (items.length > 0) {
                    result.push(items);
                }
            }
            return result;
        }).catch(() => []);
    }

    private normalizeReflectionLevel(rawLabel: string): { level: string; matchTexts: string[] } {
        const trimmed = String(rawLabel || '').trim();
        const folded = trimmed.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (folded === 'bas' || folded === 'low' || folded === 'faible') {
            return { level: 'Low', matchTexts: Array.from(new Set([trimmed, 'Bas', 'Low'])) };
        }
        if (folded === 'moyen' || folded === 'medium' || folded === 'modere') {
            return { level: 'Medium', matchTexts: Array.from(new Set([trimmed, 'Moyen', 'Medium'])) };
        }
        if (folded === 'eleve' || folded === 'high' || folded === 'haut') {
            return { level: 'High', matchTexts: Array.from(new Set([trimmed, 'Élevé', 'High'])) };
        }
        return { level: trimmed, matchTexts: trimmed ? [trimmed] : [] };
    }

    private isKnownReflectionLevelText(rawLabel: string, existingOptions: AiChatModelOption[]): boolean {
        const trimmed = String(rawLabel || '').trim();
        if (!trimmed) {
            return false;
        }
        const folded = trimmed.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (/^(bas|low|faible|moyen|medium|modere|eleve|high|haut)$/.test(folded)) {
            return true;
        }
        return existingOptions.some((o) =>
            o.level.trim().toLowerCase() === trimmed.toLowerCase()
            || o.levelMatchTexts.some((t) => t.trim().toLowerCase() === trimmed.toLowerCase())
        );
    }

    /**
     * Opens the web chat model picker and reflection-level submenu to discover
     * available models and reasoning levels for models.yaml preview and update.
     */
    public async fetchModelsFromTarget(
        target: AiChatTargetConfig,
        existingModelsConfig: AiChatTargetModelsConfig | undefined,
        options: AiChatPlaywrightOptions,
        _authRetry = false
    ): Promise<PulledModelsPayload> {
        const controller = new AbortController();
        this.activeController = controller;
        const combinedSignal = options.signal || controller.signal;

        options.onProgress?.({ step: 1, total: 3, label: 'Chrome session', detail: 'Opening warm Chrome tab', state: 'running' });
        options.onLog?.(`[1/3] Acquiring warm Chrome tab to fetch models from ${target.name} (${options.headless ? 'headless' : 'visible'})...`);
        const page = await this.browserDaemon.getOrCreatePage(`ai-chat:${target.id}`, {
            profileDir: options.profileDir,
            headless: options.headless,
            idleTimeoutMs: options.idleTimeoutMs
        });

        try {
            const currentUrl = page.url();
            const isOnTarget = currentUrl.startsWith(new URL(target.baseUrl).origin);
            options.onProgress?.({ step: 2, total: 3, label: 'Open & authenticate', detail: target.name, state: 'running' });
            if (!isOnTarget) {
                options.onStatus?.(`Opening ${target.name}...`);
                options.onLog?.(`[2/3] Navigating to ${target.baseUrl}...`);
                await page.goto(target.baseUrl, { waitUntil: 'domcontentloaded' });
            } else {
                options.onLog?.(`[2/3] Reusing active ${target.name} session (${currentUrl})`);
            }

            await this.waitForAuthAndReady(page, target, target.selectors.input, {
                ...options,
                signal: combinedSignal
            });

            options.onProgress?.({ step: 3, total: 3, label: 'Inspect model menu', detail: target.name, state: 'running' });
            options.onStatus?.(`Reading available models from ${target.name}...`);

            const pickerSelectors = existingModelsConfig?.pickerSelectors?.length
                ? existingModelsConfig.pickerSelectors
                : ['button[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button', 'button.input-area-switch', 'button.logo-pill-btn'];
            const levelMenuTexts = existingModelsConfig?.levelMenuTexts?.length
                ? existingModelsConfig.levelMenuTexts
                : ['Niveau de réflexion', 'Thinking level', 'Reasoning level'];
            const knownModelTexts = Array.from(new Set(
                (existingModelsConfig?.options || [])
                    .flatMap((o) => [o.model, ...o.modelMatchTexts])
                    .concat(['Auto', 'Helium', 'Neon', 'Carbon', 'Fast', 'Thinking', 'Pro', 'Flash'])
                    .map((t) => t.trim())
                    .filter(Boolean)
            ));

            const openPicker = async (): Promise<boolean> => {
                const match = await this.findFirstVisibleMatch(
                    page,
                    pickerSelectors,
                    2000,
                    /upload|import|add|ajouter|tool|outil|micro|voice|dictat|send|envoyer|feedback|commentaire/i
                );
                if (match) {
                    await match.locator.click();
                    await page.waitForTimeout(350);
                    return true;
                }
                for (const text of knownModelTexts) {
                    const safe = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                    const btn = page.locator(`input-area-v2 button:has-text("${safe}"), .input-area-container button:has-text("${safe}"), bard-mode-switcher button:has-text("${safe}")`).first();
                    if (await btn.isVisible().catch(() => false)) {
                        await btn.click();
                        await page.waitForTimeout(350);
                        return true;
                    }
                }
                return false;
            };

            if (!(await openPicker())) {
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-models-picker-not-found');
                throw new Error(`Model picker button not found on ${target.name}.${shot ? ` Screenshot: ${shot}` : ''}`);
            }

            const mainPanes = await this.readVisibleOverlayPanes(page);
            const mainItems = mainPanes.flat();
            if (mainItems.length === 0) {
                await page.keyboard.press('Escape');
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-models-menu-empty');
                throw new Error(`Model menu opened on ${target.name}, but no menu items were detected.${shot ? ` Screenshot: ${shot}` : ''}`);
            }

            const levelMenuLower = levelMenuTexts.map((t) => t.toLowerCase());
            const isLevelMenuItem = (lines: string[]): boolean => {
                const joined = lines.join(' ').toLowerCase();
                return levelMenuLower.some((t) => joined.includes(t))
                    || /r[eé]flexion|thinking level|reasoning level/i.test(joined);
            };

            const existingOptions = existingModelsConfig?.options || [];
            let hasAuto = false;
            const scrapedModels: Array<{ model: string; matchTexts: string[] }> = [];
            const seenModels = new Set<string>();
            const mainItemKeys = new Set<string>();
            const scrapedLevels: Array<{ level: string; matchTexts: string[] }> = [];
            const seenLevels = new Set<string>();
            const addScrapedLevel = (rawText: string): void => {
                const normalized = this.normalizeReflectionLevel(rawText);
                const key = normalized.level.toLowerCase();
                if (!normalized.level || seenLevels.has(key)) {
                    return;
                }
                seenLevels.add(key);
                scrapedLevels.push(normalized);
            };

            for (const lines of mainItems) {
                mainItemKeys.add(lines.join('|').toLowerCase());
                if (isLevelMenuItem(lines)) {
                    continue;
                }
                if (this.isKnownReflectionLevelText(lines[0], existingOptions)) {
                    addScrapedLevel(lines[0]);
                    continue;
                }
                if (lines.some((l) => /^auto$/i.test(l))) {
                    hasAuto = true;
                    continue;
                }
                if (lines.some((l) => /choisissez votre mod[eè]le|choose your model|select a model/i.test(l))) {
                    continue;
                }
                const first = lines[0];
                const second = lines[1];
                const knownNonAuto = new Set(
                    knownModelTexts.filter((t) => !/^auto$/i.test(t)).map((t) => t.toLowerCase())
                );
                const firstKnown = Boolean(first && knownNonAuto.has(first.toLowerCase()));
                const secondKnown = Boolean(second && knownNonAuto.has(second.toLowerCase()));
                const modelName = firstKnown && !secondKnown
                    ? first
                    : (secondKnown && !firstKnown
                        ? second
                        : ((second && second.length <= 24 && second.length < first.length) ? second : first));
                const key = modelName.toLowerCase();
                if (!modelName || seenModels.has(key)) {
                    continue;
                }
                seenModels.add(key);
                const existingForModel = existingOptions.find((o) => o.model.toLowerCase() === key);
                const matchTexts = Array.from(new Set([
                    modelName,
                    ...lines.slice(0, 2),
                    ...(existingForModel?.modelMatchTexts || [])
                ].map((s) => s.trim()).filter(Boolean)));
                scrapedModels.push({ model: modelName, matchTexts });
            }

            if (scrapedLevels.length === 0) {
                let levelTrigger = await this.findVisibleMenuItemByTexts(page, levelMenuTexts, 700);
                if (!levelTrigger && scrapedModels.length > 0) {
                    const preferredModel = scrapedModels.find((m) =>
                        existingOptions.some((o) => o.model.toLowerCase() === m.model.toLowerCase() && o.level.trim().length > 0)
                    ) || scrapedModels[0];
                    const firstModelItem = await this.findVisibleMenuItemByTexts(page, preferredModel.matchTexts, 1000);
                    if (firstModelItem) {
                        await firstModelItem.locator.click();
                        await page.waitForTimeout(
                            new URL(target.baseUrl).hostname === 'gemini.google.com' ? GEMINI_MODEL_CHANGE_SETTLE_MS : 350
                        );
                        levelTrigger = await this.findVisibleMenuItemByTexts(page, levelMenuTexts, 700);
                        if (!levelTrigger && (await openPicker())) {
                            const reopenedPanes = await this.readVisibleOverlayPanes(page);
                            for (const lines of reopenedPanes.flat()) {
                                if (this.isKnownReflectionLevelText(lines[0], existingOptions)) {
                                    addScrapedLevel(lines[0]);
                                }
                            }
                            if (scrapedLevels.length === 0) {
                                levelTrigger = await this.findVisibleMenuItemByTexts(page, levelMenuTexts, 1200);
                            }
                        }
                    }
                }

                if (levelTrigger && scrapedLevels.length === 0) {
                    const hoverFn = (levelTrigger.locator as any).hover;
                    if (typeof hoverFn === 'function') {
                        await hoverFn.call(levelTrigger.locator).catch(() => {});
                        await page.waitForTimeout(300);
                    }
                    let subPanes = await this.readVisibleOverlayPanes(page);
                    let subItems = subPanes
                        .flat()
                        .filter((lines) => !mainItemKeys.has(lines.join('|').toLowerCase()) && !isLevelMenuItem(lines));
                    if (subItems.length === 0) {
                        await levelTrigger.locator.click().catch(() => {});
                        await page.waitForTimeout(350);
                        subPanes = await this.readVisibleOverlayPanes(page);
                        subItems = subPanes
                            .flat()
                            .filter((lines) => !mainItemKeys.has(lines.join('|').toLowerCase()) && !isLevelMenuItem(lines));
                    }
                    for (const lines of subItems) {
                        addScrapedLevel(lines[0]);
                    }
                }
            }

            await page.keyboard.press('Escape').catch(() => {});
            await page.waitForTimeout(150);
            await page.keyboard.press('Escape').catch(() => {});

            const existingByModel = new Map<string, AiChatModelOption[]>();
            const globalExistingLevelsMap = new Map<string, { level: string; matchTexts: string[] }>();
            for (const opt of existingOptions) {
                const mKey = opt.model.trim().toLowerCase();
                if (mKey) {
                    const list = existingByModel.get(mKey) || [];
                    list.push(opt);
                    existingByModel.set(mKey, list);
                }
                const lvlTrim = opt.level.trim();
                if (lvlTrim) {
                    const lKey = lvlTrim.toLowerCase();
                    const prev = globalExistingLevelsMap.get(lKey);
                    const mergedMatches = Array.from(new Set([
                        ...(prev?.matchTexts || []),
                        ...opt.levelMatchTexts,
                        lvlTrim
                    ].map((s) => s.trim()).filter(Boolean)));
                    globalExistingLevelsMap.set(lKey, { level: prev?.level || lvlTrim, matchTexts: mergedMatches });
                }
            }
            const globalExistingLevels = Array.from(globalExistingLevelsMap.values());
            if (scrapedLevels.length === 0 && globalExistingLevels.length > 0) {
                options.onLog?.(
                    `[3/3] Reflection level submenu not exposed in live menu; preserving existing reflection levels [${globalExistingLevels.map((l) => l.level).join(', ')}] from models.yaml.`,
                    'warn'
                );
            }

            const optionsList: AiChatModelOption[] = [];
            if (hasAuto) {
                const existingAuto = existingOptions.find((o) => o.id === 'auto' || o.model.trim().toLowerCase() === 'auto');
                optionsList.push({
                    id: existingAuto?.id || 'auto',
                    label: existingAuto?.label || 'Auto',
                    model: existingAuto?.model || 'Auto',
                    level: '',
                    modelMatchTexts: Array.from(new Set(['Auto', ...(existingAuto?.modelMatchTexts || [])])),
                    levelMatchTexts: []
                });
            }
            for (const m of scrapedModels) {
                const existingOpts = existingByModel.get(m.model.toLowerCase()) || [];
                const existingLeveled = existingOpts.filter((o) => o.level.trim().length > 0);
                let effectiveLevels: Array<{ level: string; matchTexts: string[] }> = [];
                if (scrapedLevels.length > 0) {
                    effectiveLevels = scrapedLevels.map((lvl) => {
                        const existingLvl = existingLeveled.find((o) => o.level.trim().toLowerCase() === lvl.level.toLowerCase())
                            || globalExistingLevelsMap.get(lvl.level.toLowerCase());
                        const extraMatches = existingLvl
                            ? ('levelMatchTexts' in existingLvl ? existingLvl.levelMatchTexts : existingLvl.matchTexts)
                            : [];
                        return {
                            level: lvl.level,
                            matchTexts: Array.from(new Set([...lvl.matchTexts, ...extraMatches].map((s) => s.trim()).filter(Boolean)))
                        };
                    });
                } else if (existingLeveled.length > 0) {
                    effectiveLevels = existingLeveled.map((o) => ({
                        level: o.level.trim(),
                        matchTexts: Array.from(new Set([...o.levelMatchTexts, o.level.trim()].map((s) => s.trim()).filter(Boolean)))
                    }));
                } else if (globalExistingLevels.length > 0) {
                    effectiveLevels = globalExistingLevels;
                }

                if (effectiveLevels.length > 0) {
                    for (const lvl of effectiveLevels) {
                        const matchExisting = existingOpts.find((o) => o.level.trim().toLowerCase() === lvl.level.toLowerCase());
                        optionsList.push({
                            id: matchExisting?.id || `${this.slugifyModelPart(m.model)}-${this.slugifyModelPart(lvl.level)}`,
                            label: matchExisting?.label || `${m.model} - ${lvl.level}`,
                            model: m.model,
                            level: lvl.level,
                            modelMatchTexts: Array.from(new Set([...m.matchTexts, ...(matchExisting?.modelMatchTexts || [])])),
                            levelMatchTexts: Array.from(new Set([...lvl.matchTexts, ...(matchExisting?.levelMatchTexts || [])]))
                        });
                    }
                } else {
                    const matchExisting = existingOpts.find((o) => !o.level.trim());
                    optionsList.push({
                        id: matchExisting?.id || this.slugifyModelPart(m.model),
                        label: matchExisting?.label || m.model,
                        model: m.model,
                        level: '',
                        modelMatchTexts: Array.from(new Set([...m.matchTexts, ...(matchExisting?.modelMatchTexts || [])])),
                        levelMatchTexts: []
                    });
                }
            }

            if (optionsList.length === 0) {
                throw new Error(`No models could be parsed from ${target.name} menu.`);
            }

            const preferredDefault = existingModelsConfig?.defaultOptionId;
            const defaultOptionId = (preferredDefault && optionsList.some((o) => o.id === preferredDefault))
                ? preferredDefault
                : optionsList[0].id;
            const detectedModels = [
                ...(hasAuto ? ['Auto'] : []),
                ...scrapedModels.map((m) => m.model)
            ];
            const detectedLevels = Array.from(new Set(optionsList.map((o) => o.level).filter(Boolean)));

            options.onLog?.(
                `[3/3] Detected ${detectedModels.length} model(s) [${detectedModels.join(', ')}] and ${detectedLevels.length} reflection level(s) [${detectedLevels.join(', ') || 'none'}] -> ${optionsList.length} option(s).`,
                'success'
            );
            options.onProgress?.({ step: 3, total: 3, label: 'Models fetched', detail: `${optionsList.length} options`, state: 'done' });

            return {
                targetModelsConfig: {
                    targetId: target.id,
                    defaultOptionId,
                    pickerSelectors: [...pickerSelectors],
                    levelMenuTexts: [...levelMenuTexts],
                    options: optionsList
                },
                detectedModels,
                detectedLevels,
                sourceUrl: page.url()
            };
        } catch (err: unknown) {
            const code = (err as { code?: string } | null)?.code;
            if (code === 'AUTH_REQUIRED' && options.headless && !_authRetry) {
                await this.browserDaemon.dispose();
                return this.fetchModelsFromTarget(
                    target,
                    existingModelsConfig,
                    { ...options, headless: false },
                    true
                );
            }
            throw err;
        } finally {
            if (this.activeController === controller) {
                this.activeController = undefined;
            }
        }
    }

    private normalizeNotebookTitleKey(value: string): string {
        const raw = String(value || '').trim();
        const stripped = raw
            .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
            .trim();
        const base = stripped || raw;
        return base
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    private parseScrapedNotebookCard(lines: string[], attrTitle?: string): AiChatNotebookItem | null {
        const cleanedLines = (lines || [])
            .map((l) => String(l || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        if (cleanedLines.length === 0) {
            return null;
        }
        const ignoreLineRe = /^(add notebook|ajouter un notebook|discussions r[eé]centes|recent chats|notebooks?|cancel|annuler|add|ajouter|\d+\s+selected|\d+\s+s[eé]lectionn[eé]s?)$/i;
        const metaLineRe = /(\d+)\s+sources?|(created|date de cr[eé]ation|cr[eé]ation|cr[eé][eé])\s*[:\s]/i;
        const titleLine = cleanedLines.find((l) => !ignoreLineRe.test(l) && !metaLineRe.test(l));
        const attrClean = String(attrTitle || '').replace(/\s+/g, ' ').trim();
        const attrUsable = attrClean && !ignoreLineRe.test(attrClean) && !metaLineRe.test(attrClean) ? attrClean : '';
        let title = titleLine || attrUsable;
        if (titleLine && attrUsable) {
            const titleTrunc = /(\.{3}|…)$/.test(titleLine);
            const attrTrunc = /(\.{3}|…)$/.test(attrUsable);
            if (titleTrunc && !attrTrunc && attrUsable.length > titleLine.length) {
                title = attrUsable;
            }
        }
        if (!title || ignoreLineRe.test(title)) {
            return null;
        }

        const metaLine = cleanedLines.find((l) => l !== title && metaLineRe.test(l)) || '';
        let sourcesCount: number | undefined;
        let createdLabel: string | undefined;
        let updatedLabel: string | undefined;
        if (metaLine) {
            const countMatch = metaLine.match(/(\d+)\s+sources?/i);
            if (countMatch) {
                const parsed = Number(countMatch[1]);
                if (Number.isFinite(parsed)) {
                    sourcesCount = parsed;
                }
            }
            const parts = metaLine.split(/[•·]/).map((p) => p.trim()).filter(Boolean);
            const updatedPart = parts.find((p) => /updated|modified|modifi[eé]|mise [aà] jour|derni[eè]re modification/i.test(p));
            if (updatedPart && !/^\d+\s+sources?$/i.test(updatedPart)) {
                updatedLabel = updatedPart;
            }
            const createdPart = parts.find((p) => /created|date de cr[eé]ation|cr[eé]ation|cr[eé][eé]/i.test(p))
                || parts.find((p) => p !== updatedPart && !/^\d+\s+sources?$/i.test(p));
            if (createdPart && !/^\d+\s+sources?$/i.test(createdPart)) {
                createdLabel = createdPart;
            }
        }

        const stripped = title
            .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
            .trim();
        const id = this.slugifyModelPart(stripped || title);
        const matchTexts = Array.from(new Set([
            title,
            ...(stripped && stripped !== title ? [stripped] : [])
        ]));
        return {
            id,
            title,
            ...(sourcesCount !== undefined ? { sourcesCount } : {}),
            ...(createdLabel ? { createdLabel } : {}),
            ...(updatedLabel ? { updatedLabel } : {}),
            matchTexts
        };
    }

    /**
     * Opens the web chat attachment (+) menu and "Notebooks" modal, scrolls through
     * all available notebooks to collect titles and metadata, and closes via Cancel.
     */
    public async fetchNotebooksFromTarget(
        target: AiChatTargetConfig,
        options: AiChatPlaywrightOptions,
        _authRetry = false
    ): Promise<PulledNotebooksPayload> {
        const controller = new AbortController();
        this.activeController = controller;
        const combinedSignal = options.signal || controller.signal;

        options.onProgress?.({ step: 1, total: 3, label: 'Chrome session', detail: 'Opening warm Chrome tab', state: 'running' });
        options.onLog?.(`[1/3] Acquiring warm Chrome tab to fetch notebooks from ${target.name} (${options.headless ? 'headless' : 'visible'})...`);
        const page = await this.browserDaemon.getOrCreatePage(`ai-chat:${target.id}`, {
            profileDir: options.profileDir,
            headless: options.headless,
            idleTimeoutMs: options.idleTimeoutMs
        });

        try {
            const currentUrl = page.url();
            const isOnTarget = currentUrl.startsWith(new URL(target.baseUrl).origin);
            options.onProgress?.({ step: 2, total: 3, label: 'Open & authenticate', detail: target.name, state: 'running' });
            if (!isOnTarget) {
                options.onStatus?.(`Opening ${target.name}...`);
                options.onLog?.(`[2/3] Navigating to ${target.baseUrl}...`);
                await page.goto(target.baseUrl, { waitUntil: 'domcontentloaded' });
            } else {
                options.onLog?.(`[2/3] Reusing active ${target.name} session (${currentUrl})`);
            }

            await this.waitForAuthAndReady(page, target, target.selectors.input, {
                ...options,
                signal: combinedSignal
            });

            options.onProgress?.({ step: 3, total: 3, label: 'Inspect Notebooks modal', detail: target.name, state: 'running' });
            options.onStatus?.(`Opening Notebooks picker on ${target.name}...`);

            await this.openNotebooksModalFromMenu(page, target, options, 'fetching notebooks');

            const collected = new Map<string, AiChatNotebookItem>();
            let stagnantPasses = 0;
            for (let pass = 0; pass < 25; pass++) {
                this.throwIfAborted(combinedSignal);
                const step = await page.locator('body').evaluate((body: any): {
                    foundDialog: boolean;
                    cards: Array<{ lines: string[]; attrTitle: string }>;
                    scrolledMore: boolean;
                } => {
                    const doc = body?.ownerDocument;
                    const win = doc?.defaultView;
                    if (!doc || !win) {
                        return { foundDialog: false, cards: [], scrolledMore: false };
                    }
                    const isElVisible = (el: any): boolean => {
                        if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                        const style = win.getComputedStyle(el);
                        if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                            return false;
                        }
                        const rect = el.getBoundingClientRect();
                        return rect.width > 0 && rect.height > 0;
                    };
                    const extractCleanLines = (root: any): string[] => {
                        const chunks: string[] = [];
                        const walk = (node: any): void => {
                            if (!node) return;
                            if (node.nodeType === 3) {
                                chunks.push(node.textContent || '');
                                return;
                            }
                            if (node.nodeType !== 1) return;
                            const tag = String(node.tagName || '').toLowerCase();
                            if (tag === 'mat-icon' || tag === 'svg' || tag === 'script' || tag === 'style') return;
                            if (node.getAttribute?.('aria-hidden') === 'true') return;
                            if (tag === 'br') {
                                chunks.push('\n');
                                return;
                            }
                            const isBlock = /^(div|p|span|li|h[1-6])$/.test(tag);
                            const children = node.childNodes ? Array.from(node.childNodes) : [];
                            for (const child of children) {
                                walk(child);
                            }
                            if (isBlock) chunks.push('\n');
                        };
                        walk(root);
                        return chunks
                            .join('')
                            .split('\n')
                            .map((s) => s.replace(/\s+/g, ' ').trim())
                            .filter((s) => s.length > 0);
                    };

                    let dialog: any = doc.querySelector('notebooks-dialog');
                    if (!dialog || !isElVisible(dialog)) {
                        const overlays = Array.from(doc.querySelectorAll('.cdk-overlay-pane, [role="dialog"], mat-dialog-container'))
                            .filter(isElVisible);
                        dialog = overlays.find((el: any) => /add notebook|ajouter un notebook|\d+\s+sources?/i.test(String(el.innerText || '')))
                            || overlays[overlays.length - 1];
                    }
                    if (!dialog) {
                        return { foundDialog: false, cards: [], scrolledMore: false };
                    }

                    const cards: Array<{ lines: string[]; attrTitle: string }> = [];
                    const structuredOptions: any[] = Array.from(
                        dialog.querySelectorAll('mat-list-option.notebook-item-container, [data-test-id="notebook-list"] mat-list-option[role="option"]')
                    ).filter(isElVisible);

                    if (structuredOptions.length > 0) {
                        for (const opt of structuredOptions) {
                            const titleEl = opt.querySelector('[data-test-id="notebook-item-title"], .notebook-item-title');
                            const metaEl = opt.querySelector('.notebook-item-metadata');
                            const titleText = String(titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
                            const metaText = String(metaEl?.textContent || '').replace(/\s+/g, ' ').trim();
                            const lines = [titleText, metaText].filter(Boolean);
                            if (lines.length > 0) {
                                cards.push({ lines, attrTitle: titleText });
                            }
                        }
                    } else {
                        const rawCandidates = Array.from(
                            (dialog as any).querySelectorAll('[role="option"], [role="checkbox"], [role="listitem"], mat-list-option, button, li, div[tabindex]')
                        ).filter((el: any) => {
                            if (!isElVisible(el)) return false;
                            const rect = el.getBoundingClientRect();
                            if (rect.height < 24 || rect.height > 150 || rect.width < 120) return false;
                            const txt = String(el.innerText || '').trim();
                            if (!txt || /^(cancel|annuler|add|ajouter|add notebook|ajouter un notebook|\d+\s+selected)$/i.test(txt)) {
                                return false;
                            }
                            const sourceMatches = txt.match(/\d+\s+sources?/gi);
                            if (sourceMatches && sourceMatches.length > 1) {
                                return false;
                            }
                            return true;
                        });

                        const candSet = new Set(rawCandidates);
                        for (const el of rawCandidates) {
                            let hasParentCand = false;
                            let cur = (el as any).parentElement;
                            while (cur && cur !== dialog) {
                                if (candSet.has(cur)) {
                                    hasParentCand = true;
                                    break;
                                }
                                cur = cur.parentElement;
                            }
                            if (hasParentCand) continue;
                            const lines = extractCleanLines(el);
                            if (lines.length === 0) continue;
                            const titledNodes = [el, ...Array.from((el as any).querySelectorAll('[title], [aria-label]'))];
                            let attrTitle = '';
                            for (const tn of titledNodes) {
                                const candidate = String((tn as any).getAttribute?.('title') || (tn as any).getAttribute?.('aria-label') || '').trim();
                                if (candidate.length > attrTitle.length) {
                                    attrTitle = candidate;
                                }
                            }
                            cards.push({ lines, attrTitle });
                        }
                    }

                    let scrolledMore = false;
                    const scrollCandidates = [dialog.querySelector('infinite-scroller, .mat-mdc-dialog-content'), dialog, ...Array.from((dialog as any).querySelectorAll('*'))].filter((el: any) => {
                        if (!isElVisible(el)) return false;
                        const style = win.getComputedStyle(el);
                        const ov = style?.overflowY || '';
                        return (ov === 'auto' || ov === 'scroll' || ov === 'overlay') && el.scrollHeight > el.clientHeight + 8;
                    });
                    const scroller: any = scrollCandidates.sort((a: any, b: any) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];
                    if (scroller && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4) {
                        const beforeTop = scroller.scrollTop;
                        scroller.scrollTop = Math.min(scroller.scrollHeight, beforeTop + Math.max(180, Math.floor(scroller.clientHeight * 0.72)));
                        scrolledMore = scroller.scrollTop > beforeTop + 1;
                    }
                    return { foundDialog: true, cards, scrolledMore };
                }).catch(() => ({ foundDialog: false, cards: [], scrolledMore: false }));

                if (!step.foundDialog) {
                    if (pass === 0) {
                        await page.waitForTimeout(500);
                        continue;
                    }
                    break;
                }

                const beforeSize = collected.size;
                for (const card of step.cards) {
                    const parsed = this.parseScrapedNotebookCard(card.lines, card.attrTitle);
                    if (!parsed) continue;
                    const key = this.normalizeNotebookTitleKey(parsed.title).replace(/\.{3}$|…$/, '').trim();
                    const existing = collected.get(key);
                    if (!existing) {
                        collected.set(key, parsed);
                    } else {
                        const prevTrunc = /(\.{3}|…)$/.test(existing.title);
                        const nextTrunc = /(\.{3}|…)$/.test(parsed.title);
                        const bestTitle = (prevTrunc && !nextTrunc && parsed.title.length > existing.title.length)
                            ? parsed.title
                            : existing.title;
                        collected.set(key, {
                            ...existing,
                            title: bestTitle,
                            sourcesCount: existing.sourcesCount ?? parsed.sourcesCount,
                            createdLabel: existing.createdLabel || parsed.createdLabel,
                            matchTexts: Array.from(new Set([...existing.matchTexts, ...parsed.matchTexts, bestTitle]))
                        });
                    }
                }

                if (collected.size === beforeSize) {
                    stagnantPasses++;
                } else {
                    stagnantPasses = 0;
                }

                if (!step.scrolledMore || stagnantPasses >= 3) {
                    break;
                }
                await page.waitForTimeout(260);
            }

            const cancelSelectors = Array.from(new Set([
                'notebooks-dialog .header button',
                ...(target.selectors.notebookModalCancelButton || []),
                'button:has-text("Cancel")',
                'button:has-text("Annuler")'
            ]));
            const cancelBtn = await this.findFirstVisibleMatch(page, cancelSelectors, 800);
            if (cancelBtn) {
                await cancelBtn.locator.click().catch(() => {});
            } else {
                await page.keyboard.press('Escape').catch(() => {});
            }
            await page.waitForTimeout(150);

            const notebooks = Array.from(collected.values()).map((nb, idx) => ({
                ...nb,
                recentOrder: idx + 1
            }));
            if (notebooks.length === 0) {
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-notebooks-empty');
                throw new Error(`Opened Notebooks dialog on ${target.name}, but no notebook items were detected.${shot ? ` Screenshot: ${shot}` : ''}`);
            }

            options.onLog?.(`[3/3] Scraped ${notebooks.length} notebook(s) from ${target.name}.`, 'success');
            options.onProgress?.({ step: 3, total: 3, label: 'Notebooks fetched', detail: `${notebooks.length} notebook(s)`, state: 'done' });
            return {
                notebooks,
                sourceUrl: page.url()
            };
        } catch (err: unknown) {
            const code = (err as { code?: string } | null)?.code;
            if (code === 'AUTH_REQUIRED' && options.headless && !_authRetry) {
                await this.browserDaemon.dispose();
                return this.fetchNotebooksFromTarget(
                    target,
                    { ...options, headless: false },
                    true
                );
            }
            throw err;
        } finally {
            if (this.activeController === controller) {
                this.activeController = undefined;
            }
        }
    }

    private async findCustomizeSkillCard(
        page: PlaywrightPageLike,
        candidates: string[]
    ): Promise<{ cardIndex: number; matchedName: string } | null> {
        const normalizedCandidates = Array.from(new Set(
            (candidates || []).map((c) => String(c || '').trim().toLowerCase()).filter(Boolean)
        ));
        if (normalizedCandidates.length === 0) {
            return null;
        }

        const cards = await page.locator('body').evaluate((body: any): Array<{
            cardIndex: number;
            ariaLabel: string;
            textContent: string;
        }> => {
            const doc = body?.ownerDocument;
            const win = doc?.defaultView;
            if (!doc || !win) {
                return [];
            }
            const oldMarked: any[] = Array.from(doc.querySelectorAll('[data-vfe-skill-card-idx]'));
            for (const el of oldMarked) {
                el.removeAttribute?.('data-vfe-skill-card-idx');
            }
            const isElVisible = (el: any): boolean => {
                if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                const style = win.getComputedStyle(el);
                if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            };

            const cards: any[] = Array.from(doc.querySelectorAll('customize-card, .skills-grid > *')).filter(isElVisible);
            return cards.map((card: any, i: number) => {
                card.setAttribute?.('data-vfe-skill-card-idx', String(i));
                const primaryBtn = card.querySelector('button.card-primary-action[data-card-id], button.card-primary-action');
                return {
                    cardIndex: i,
                    ariaLabel: String(primaryBtn?.getAttribute?.('aria-label') || '').trim().toLowerCase(),
                    textContent: String(card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
                };
            });
        }).catch(() => [] as Array<{ cardIndex: number; ariaLabel: string; textContent: string }>);

        for (const card of cards) {
            for (const wanted of normalizedCandidates) {
                if (
                    card.ariaLabel === wanted
                    || card.ariaLabel.startsWith(`${wanted},`)
                    || card.ariaLabel.startsWith(`${wanted} `)
                    || card.textContent.includes(wanted)
                ) {
                    return { cardIndex: card.cardIndex, matchedName: wanted };
                }
            }
        }
        return null;
    }

    private parseSkillDocument(raw: string): { name: string; description: string; instructions: string } {
        const text = String(raw || '').replace(/^\uFEFF/, '').trim();
        if (!text) {
            return { name: '', description: '', instructions: '' };
        }
        const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
        if (fmMatch) {
            const fm = parseSimpleYaml<Record<string, unknown>>(fmMatch[1]) || {};
            const body = fmMatch[2].trim();
            return {
                name: String(fm.name || '').trim(),
                description: String(fm.description || '').trim(),
                instructions: body || String(fm.instructions || '').trim()
            };
        }
        if (/^(name|description|instructions)\s*:/m.test(text)) {
            const parsed = parseSimpleYaml<Record<string, unknown>>(text) || {};
            if (parsed.instructions || parsed.description) {
                return {
                    name: String(parsed.name || '').trim(),
                    description: String(parsed.description || '').trim(),
                    instructions: String(parsed.instructions || '').trim()
                };
            }
        }
        return { name: '', description: '', instructions: text };
    }

    private readSkillTextFromZip(zipPath: string): Promise<string> {
        const py = [
            'import sys, zipfile',
            'with zipfile.ZipFile(sys.argv[1]) as z:',
            '    names = [n for n in z.namelist() if not n.endswith("/")]',
            '    target = next((n for n in names if n.lower().endswith("skill.md")), None)',
            '    if not target:',
            '        target = next((n for n in names if n.lower().endswith((".md", ".yaml", ".yml", ".txt"))), None)',
            '    if target:',
            '        sys.stdout.write(z.read(target).decode("utf-8", errors="replace"))'
        ].join('\n');
        const run = (bin: string): Promise<string> => new Promise((resolve, reject) => {
            execFile(bin, ['-c', py, zipPath], { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(String(stdout || ''));
                }
            });
        });
        return run('python3').catch(() => run('python')).catch(() => '');
    }

    private async readCustomizeSkillModalFields(page: PlaywrightPageLike): Promise<{
        name: string;
        description: string;
        instructions: string;
    }> {
        const deadline = Date.now() + 4000;
        let last = { name: '', description: '', instructions: '' };
        while (Date.now() < deadline) {
            const raw = await page.locator('body').evaluate((body: any): {
                name: string;
                description: string;
                instructions: string;
            } => {
                const doc = body?.ownerDocument;
                const win = doc?.defaultView;
                if (!doc || !win) return { name: '', description: '', instructions: '' };
                const isVisible = (el: any): boolean => {
                    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
                    const style = win.getComputedStyle(el);
                    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                    const rect = el.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0;
                };
                const readVal = (el: any): string => {
                    if (!el) return '';
                    if (typeof el.value === 'string') return el.value.trim();
                    return String(el.innerText || el.textContent || '').trim();
                };
                const skillEditor = doc.querySelector('skill-editor, skill-editor-container');
                if (skillEditor) {
                    const directName = readVal(skillEditor.querySelector('input.editor-title-input, .title-section input'));
                    const directDesc = readVal(skillEditor.querySelector('.description-text, .description-section [contenteditable], .description-section [role="textbox"]'));
                    const directInstr = readVal(skillEditor.querySelector('.content-editable, .instructions-section [contenteditable], .instructions-section [role="textbox"]'));
                    if (directDesc || directInstr) {
                        return { name: directName, description: directDesc, instructions: directInstr };
                    }
                }
                const scope = doc.querySelector('.cdk-overlay-pane [role="dialog"], .cdk-overlay-pane mat-dialog-container, [role="dialog"], mat-dialog-container')
                    || skillEditor
                    || doc.querySelector('main')
                    || body;
                const controls: any[] = Array.from(
                    scope.querySelectorAll('input:not([type="search"]):not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable]:not([contenteditable="false"])')
                ).filter(isVisible);
                const labelOf = (el: any): string => {
                    const parts: string[] = [
                        String(el.getAttribute?.('aria-label') || ''),
                        String(el.getAttribute?.('placeholder') || ''),
                        String(el.getAttribute?.('name') || ''),
                        String(el.getAttribute?.('formcontrolname') || ''),
                        String(el.getAttribute?.('data-test-id') || '')
                    ];
                    const labelledBy = String(el.getAttribute?.('aria-labelledby') || '').trim();
                    if (labelledBy) {
                        for (const id of labelledBy.split(/\s+/)) {
                            const ref = doc.getElementById?.(id);
                            if (ref) parts.push(String(ref.textContent || ''));
                        }
                    }
                    if (el.labels && el.labels.length > 0) {
                        for (const lbl of Array.from(el.labels) as any[]) {
                            parts.push(String(lbl?.textContent || ''));
                        }
                    }
                    const container = el.closest?.('mat-form-field, [class*="field" i], [class*="input" i]') || el.parentElement;
                    if (container) {
                        const lblEl = container.querySelector?.('mat-label, label, [class*="label" i]');
                        if (lblEl && lblEl !== el && !el.contains?.(lblEl)) {
                            parts.push(String(lblEl.textContent || ''));
                        }
                        const prev = container.previousElementSibling;
                        const prevText = String(prev?.textContent || '').trim();
                        if (prevText && prevText.length <= 40) {
                            parts.push(prevText);
                        }
                    }
                    const directPrev = el.previousElementSibling;
                    const directPrevText = String(directPrev?.textContent || '').trim();
                    if (directPrevText && directPrevText.length <= 40) {
                        parts.push(directPrevText);
                    }
                    return parts.join(' ').replace(/\s+/g, ' ').trim();
                };

                const named = controls.find((el) => /\b(name|nom|title|titre)\b/i.test(labelOf(el)) && !/search|recherch/i.test(labelOf(el)));
                const desc = controls.find((el) => el !== named && /\bdesc/i.test(labelOf(el)));
                const instr = controls.find((el) => el !== named && el !== desc && /\b(instructions?|prompt|body|content|contenu|skill)\b/i.test(labelOf(el)));

                const inputs = controls.filter((el) => String(el.tagName || '').toLowerCase() === 'input' && !/search|recherch/i.test(labelOf(el)));
                const multiline = controls.filter((el) => {
                    const tag = String(el.tagName || '').toLowerCase();
                    return tag === 'textarea' || Boolean(el.isContentEditable) || (el.hasAttribute?.('contenteditable') && el.getAttribute?.('contenteditable') !== 'false');
                });

                const nameEl = named || inputs[0] || (multiline.length >= 3 ? multiline[0] : null);
                const remainingMultiline = multiline.filter((el) => el !== nameEl);
                const descEl = desc || (remainingMultiline.length >= 2 ? remainingMultiline[0] : null);
                const instrEl = instr || remainingMultiline.filter((el) => el !== descEl).slice(-1)[0] || null;

                return {
                    name: readVal(nameEl),
                    description: readVal(descEl),
                    instructions: readVal(instrEl)
                };
            }).catch(() => ({ name: '', description: '', instructions: '' }));

            if (raw.instructions && /^---\r?\n/.test(raw.instructions)) {
                const parsed = this.parseSkillDocument(raw.instructions);
                last = {
                    name: raw.name || parsed.name,
                    description: raw.description || parsed.description,
                    instructions: parsed.instructions || raw.instructions
                };
            } else {
                last = raw;
            }
            if (last.instructions || last.description) {
                return last;
            }
            await page.waitForTimeout(200);
        }
        return last;
    }

    private async openCustomizeSkillCardMenu(
        page: PlaywrightPageLike,
        cardIndex: number
    ): Promise<boolean> {
        const cardAttrSel = `[data-vfe-skill-card-idx="${cardIndex}"]`;
        const menuBtns = page.locator(
            `${cardAttrSel} .card-action-container button, `
            + `${cardAttrSel} button[aria-haspopup="menu"], `
            + `${cardAttrSel} button[aria-expanded], `
            + `${cardAttrSel} button[aria-label*="More" i], `
            + `${cardAttrSel} button[aria-label*="Plus" i], `
            + `${cardAttrSel} button[aria-label*="Option" i]`
        );
        const menuCount = await menuBtns.count().catch(() => 0);
        if (menuCount === 0) {
            return false;
        }
        const menuBtn = menuBtns.nth(menuCount - 1);
        if (!(await menuBtn.isVisible().catch(() => false))) {
            return false;
        }
        await menuBtn.click();
        await page.waitForTimeout(350);
        return true;
    }

    private async downloadCustomizeSkillFromMenu(
        page: PlaywrightPageLike,
        options: AiChatPlaywrightOptions
    ): Promise<{ name: string; description: string; instructions: string }> {
        const downloadItem = await this.findVisibleMenuItemByTexts(page, ['Télécharger', 'Download'], 1500);
        if (!downloadItem) {
            return { name: '', description: '', instructions: '' };
        }
        const anyPage = page as any;
        if (typeof anyPage.waitForEvent !== 'function') {
            return { name: '', description: '', instructions: '' };
        }
        options.onLog?.('[4/4] Downloading skill package from Gemini Skills...');
        try {
            const [download] = await Promise.all([
                anyPage.waitForEvent('download', { timeout: 8000 }),
                downloadItem.locator.click()
            ]);
            const filePath = typeof download?.path === 'function' ? await download.path() : '';
            const suggested = typeof download?.suggestedFilename === 'function' ? String(download.suggestedFilename() || '') : '';
            if (!filePath || !fs.existsSync(filePath)) {
                return { name: '', description: '', instructions: '' };
            }
            const rawText = /\.zip$/i.test(suggested) || /\.zip$/i.test(filePath)
                ? await this.readSkillTextFromZip(filePath)
                : await fs.promises.readFile(filePath, 'utf8');
            if (typeof download?.delete === 'function') {
                await download.delete().catch(() => {});
            }
            return this.parseSkillDocument(rawText);
        } catch {
            return { name: '', description: '', instructions: '' };
        }
    }

    /**
     * Pulls the latest skill definition (name, description, instructions) from
     * Google Gemini Skills (not Gems) into the local reusable YAML preset.
     */
    public async syncSkillFromTarget(
        target: AiChatTargetConfig,
        skill: AiChatSkillDefinition,
        options: AiChatPlaywrightOptions,
        _authRetry = false
    ): Promise<PulledSkillPayload> {
        const controller = new AbortController();
        this.activeController = controller;
        const combinedSignal = options.signal || controller.signal;

        const skillsUrl = normalizeGeminiSkillsUrl(target.skillsUrl);
        options.onProgress?.({ step: 1, total: 4, label: 'Chrome session', detail: 'Opening warm Chrome tab', state: 'running' });
        options.onLog?.(`[1/4] Acquiring warm Chrome tab for Gemini Skills sync...`);
        const page = await this.browserDaemon.getOrCreatePage(`ai-chat-skill:${target.id}`, {
            profileDir: options.profileDir,
            headless: options.headless,
            idleTimeoutMs: options.idleTimeoutMs
        });

        try {
            options.onProgress?.({ step: 2, total: 4, label: 'Open Gemini Skills', detail: skillsUrl, state: 'running' });
            options.onStatus?.(`Opening ${target.name} Skills (${skillsUrl})...`);
            options.onLog?.(`[2/4] Navigating to ${skillsUrl}...`);
            await page.goto(skillsUrl, { waitUntil: 'domcontentloaded' });
            await this.waitForAuthAndReady(
                page,
                target,
                [
                    ...target.selectors.skillListItem,
                    'input[type="search"]',
                    'input[placeholder*="Rechercher" i]',
                    'input[placeholder*="Search" i]',
                    ...target.selectors.skillNameField,
                    'main'
                ],
                { ...options, signal: combinedSignal }
            );
            if (!/\/customize\/skills/i.test(page.url())) {
                await page.goto(skillsUrl, { waitUntil: 'domcontentloaded' });
            }

            options.onProgress?.({ step: 3, total: 4, label: 'Locate skill', detail: skill.name, state: 'running' });
            options.onLog?.(`[3/4] Searching for Gemini skill "${skill.name}"...`);
            const strippedName = String(skill.name || '')
                .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
                .trim();
            const candidates = Array.from(new Set([
                skill.name,
                strippedName,
                skill.id,
                String(skill.id || '').replace(/-builder$/i, '')
            ].filter(Boolean)));

            let cardMatch: { cardIndex: number; matchedName: string } | null = null;
            const loadDeadline = Date.now() + 8000;
            while (Date.now() < loadDeadline) {
                this.throwIfAborted(combinedSignal);
                cardMatch = await this.findCustomizeSkillCard(page, candidates);
                if (cardMatch) {
                    break;
                }
                const renderedCount = await page.locator('customize-card, .skills-grid > *').count().catch(() => 0);
                if (renderedCount > 0) {
                    break;
                }
                await page.waitForTimeout(250);
            }
            if (!cardMatch) {
                const searchInput = await this.findFirstVisibleMatch(page, [
                    'input[type="search"]',
                    'input[placeholder*="Rechercher" i]',
                    'input[placeholder*="Search" i]'
                ], 1500);
                if (searchInput) {
                    await searchInput.locator.fill(strippedName || skill.id).catch(() => {});
                    await page.waitForTimeout(500);
                    cardMatch = await this.findCustomizeSkillCard(page, candidates);
                }
            }

            let clicked = false;
            if (!cardMatch) {
                for (const candidate of candidates) {
                    const textMatch = page.getByText(candidate, { exact: false }).first();
                    if (await textMatch.isVisible().catch(() => false)) {
                        options.onStatus?.(`Opening Gemini skill "${candidate}"...`);
                        options.onLog?.(`[3/4] Opened skill "${candidate}".`);
                        await textMatch.click();
                        clicked = true;
                        break;
                    }
                }
            }

            if (!cardMatch && !clicked) {
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-skill-not-found');
                throw new Error(
                    `Could not locate Gemini skill "${skill.name}" on ${skillsUrl}. Open it in Chrome or adjust selectors in targets.yaml.${shot ? ` Screenshot: ${shot}` : ''}`
                );
            }

            options.onProgress?.({ step: 4, total: 4, label: 'Read skill fields', detail: skill.name, state: 'running' });
            options.onLog?.(`[4/4] Reading name, description, and instructions from Gemini Skills...`);
            let extracted = { name: '', description: '', instructions: '' };
            if (cardMatch) {
                const cardAttrSel = `[data-vfe-skill-card-idx="${cardMatch.cardIndex}"]`;
                if (await this.openCustomizeSkillCardMenu(page, cardMatch.cardIndex)) {
                    const manualEditItem = await this.findVisibleMenuItemByTexts(page, [
                        'Modifier manuellement',
                        'Edit manually'
                    ], 1500);
                    if (manualEditItem) {
                        options.onLog?.(`[4/4] Opening "${manualEditItem.text}"...`);
                        await manualEditItem.locator.click();
                        await page.waitForTimeout(450);
                        extracted = await this.readCustomizeSkillModalFields(page);
                        await page.keyboard.press('Escape').catch(() => {});
                    } else {
                        extracted = await this.downloadCustomizeSkillFromMenu(page, options);
                    }
                }
                if (!extracted.instructions) {
                    if (await this.openCustomizeSkillCardMenu(page, cardMatch.cardIndex)) {
                        const downloaded = await this.downloadCustomizeSkillFromMenu(page, options);
                        if (downloaded.instructions || downloaded.description) {
                            extracted = {
                                name: extracted.name || downloaded.name,
                                description: extracted.description || downloaded.description,
                                instructions: downloaded.instructions || extracted.instructions
                            };
                        } else {
                            await page.keyboard.press('Escape').catch(() => {});
                        }
                    }
                }
                if (!extracted.instructions && !extracted.description) {
                    const primaryBtn = page.locator(`${cardAttrSel} button.card-primary-action`).first();
                    const ariaLabel = await primaryBtn.evaluate((el: any): string =>
                        String(el?.getAttribute?.('aria-label') || '')
                    ).catch(() => '');
                    if (ariaLabel) {
                        const sepDash = ariaLabel.indexOf(' - ');
                        const sepComma = ariaLabel.indexOf(', ');
                        if (sepDash > 0 && (sepComma < 0 || sepDash < sepComma)) {
                            extracted.name = ariaLabel.slice(0, sepDash).trim();
                            extracted.description = ariaLabel.slice(sepDash + 3).trim();
                        } else if (sepComma > 0) {
                            extracted.name = ariaLabel.slice(0, sepComma).trim();
                            extracted.description = ariaLabel.slice(sepComma + 2).trim();
                        } else {
                            extracted.name = ariaLabel.trim() || skill.name;
                            extracted.description = skill.description;
                        }
                    }
                }
            } else {
                await page.waitForTimeout(500);
                extracted = await this.readCustomizeSkillModalFields(page);
                if (!extracted.instructions && !extracted.description) {
                    extracted = {
                        name: (await this.readFieldValue(page, target.selectors.skillNameField)) || skill.name,
                        description: await this.readFieldValue(page, target.selectors.skillDescriptionField),
                        instructions: await this.readFieldValue(page, target.selectors.skillInstructionsField)
                    };
                }
            }

            const name = extracted.name || (await this.readFieldValue(page, target.selectors.skillNameField)) || skill.name;
            const description = extracted.description || (await this.readFieldValue(page, target.selectors.skillDescriptionField));
            const instructions = extracted.instructions || (await this.readFieldValue(page, target.selectors.skillInstructionsField));

            if (!instructions && !description) {
                const shot = await this.captureDebugScreenshot(page, options.debugDir, 'ai-chat-skill-empty');
                throw new Error(
                    `Opened skill "${skill.name}" but could not read description/instructions fields. Update skill*Field selectors in targets.yaml.${shot ? ` Screenshot: ${shot}` : ''}`
                );
            }

            options.onProgress?.({ step: 4, total: 4, label: 'Skill synced', detail: name, state: 'done' });
            return {
                name,
                description: description || skill.description,
                instructions: instructions || skill.instructions,
                sourceUrl: page.url()
            };
        } catch (err: unknown) {
            const code = (err as { code?: string } | null)?.code;
            if (code === 'AUTH_REQUIRED' && options.headless && !_authRetry) {
                await this.browserDaemon.dispose();
                return this.syncSkillFromTarget(
                    target,
                    skill,
                    { ...options, headless: false },
                    true
                );
            }
            throw err;
        } finally {
            if (this.activeController === controller) {
                this.activeController = undefined;
            }
        }
    }
}
