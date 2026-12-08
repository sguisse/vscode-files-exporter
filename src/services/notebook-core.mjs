// Shared Gemini Notebook sync logic. Bundled by the extension and copied into notebook_autonomous_sync.zip.
// Keep this module free of VS Code and Playwright imports: callers inject `chromium`.
import fs from 'fs';
import os from 'os';
import path from 'path';

export const NOTEBOOK_REPORT_SUBDIR = 'notebook';
export const ACTION_TIMEOUT_MS = 30000;
export const SYNC_DEADLINE_MS = 15 * 60 * 1000;
export const SIGN_IN_TIMEOUT_MS = 300000;
export const MAX_DELETIONS = 50;

export function normalizeExt(ext) {
    return String(ext).replace(/^\./, '').toLowerCase();
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildPattern(filenameRoot, ext) {
    return new RegExp(`^${escapeRegex(filenameRoot)}_.*\\.${escapeRegex(normalizeExt(ext))}$`, 'i');
}

export function deriveFilenameRoot(filePath) {
    const stem = path.parse(filePath).name;
    const lastUnderscore = stem.lastIndexOf('_');
    return lastUnderscore > 0 ? stem.slice(0, lastUnderscore) : stem;
}

export function formatTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function yamlList(items) {
    return items.length ? '\n' + items.map((item) => `  - ${JSON.stringify(item)}`).join('\n') : ' []';
}

export function getNotebookUrl(notebookId, baseUrl) {
    const id = String(notebookId ?? '').trim();
    if (!id || id === '.' || id === '..') {
        throw new Error('Enter a valid Notebook ID.');
    }
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error('Notebook Base URL must be an HTTP(S) URL without credentials, query, or fragment.');
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(id)}`;
    return url.toString();
}

/** Local files to upload (sorted absolute paths). A file path is returned as-is. */
export function listFilesToPush(sourcePath, ext = 'txt', filenameRoot) {
    const resolved = path.resolve(sourcePath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Source path does not exist: ${resolved}`);
    }
    if (fs.statSync(resolved).isFile()) {
        return [resolved];
    }
    const extSuffix = `.${normalizeExt(ext)}`;
    const rootFilter = filenameRoot?.trim() ? buildPattern(filenameRoot.trim(), ext) : null;
    return fs.readdirSync(resolved, { withFileTypes: true })
        .filter((entry) => entry.isFile()
            && entry.name.toLowerCase().endsWith(extSuffix)
            && (!rootFilter || rootFilter.test(entry.name)))
        .map((entry) => path.join(resolved, entry.name))
        .sort();
}

async function waitForNotebookPage(context, target, timeoutMs = SIGN_IN_TIMEOUT_MS) {
    // Watches every tab: the Google sign-in can continue in a new tab or window.
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const pages = context.pages().filter((p) => !p.isClosed());
        if (pages.length === 0) {
            throw new Error('The Chrome window was closed before the notebook was reached. Keep it open and sign in to Google.');
        }
        // The SSO redirect URL carries the notebook URL in its query string, so match the real page (origin + path) only.
        const found = pages.find((p) => {
            try {
                const url = new URL(p.url());
                return url.origin === target.origin && url.pathname.startsWith(target.pathname);
            } catch {
                return false;
            }
        });
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('Timed out waiting for the notebook page. Sign in to Google in the Chrome window, then retry.');
}

async function saveDebugScreenshot(page) {
    try {
        const dir = path.join(os.tmpdir(), 'files-exporter-notebook-debug');
        await fs.promises.mkdir(dir, { recursive: true });
        const file = path.join(dir, `notebook-${formatTimestamp()}.png`);
        await page.screenshot({ path: file, timeout: 5000 });
        return file;
    } catch {
        return undefined;
    }
}

/**
 * Opens the notebook in a persistent Chrome profile (keeps the Google SSO login), runs `action(page)`
 * with a global deadline, and always closes Chrome afterwards.
 */
export async function withNotebookSession({ chromium, profileDir, notebookUrl, log = (_message) => {}, action }) {
    await fs.promises.mkdir(profileDir, { recursive: true });
    log(`Opening notebook ${notebookUrl} (complete the SSO login in Chrome if prompted)...`);
    // Automation flags make Google block the SSO sign-in and trigger the --no-sandbox warning.
    const context = await chromium.launchPersistentContext(profileDir, {
        channel: 'chrome',
        headless: false,
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-automation'],
        args: ['--disable-blink-features=AutomationControlled'],
    });
    let deadlineTimer;
    try {
        context.setDefaultTimeout(ACTION_TIMEOUT_MS);
        const firstPage = context.pages()[0] || await context.newPage();
        await firstPage.goto(notebookUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
        log('If Google asks you to sign in, complete it in the Chrome window and keep it open (waiting up to 5 minutes)...');
        const page = await waitForNotebookPage(context, new URL(notebookUrl));
        // The notebook keeps connections open, so "networkidle" never settles: wait for the DOM instead.
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        log(`Notebook page reached: ${page.url()}`);
        page.setDefaultTimeout(ACTION_TIMEOUT_MS);

        // Closing the context in `finally` unblocks any pending Playwright call once the deadline fires.
        const deadline = new Promise((_, reject) => {
            deadlineTimer = setTimeout(
                () => reject(new Error(`The notebook sync took longer than ${SYNC_DEADLINE_MS / 60000} minutes and was stopped.`)),
                SYNC_DEADLINE_MS
            );
        });
        try {
            return await Promise.race([action(page), deadline]);
        } catch (err) {
            const debugPath = await saveDebugScreenshot(page);
            throw new Error(`${err.message}${debugPath ? ` (page screenshot: ${debugPath})` : ''}`);
        }
    } finally {
        clearTimeout(deadlineTimer);
        await context.close().catch(() => {});
    }
}

async function findMatchingSources(page, pattern, log) {
    const locator = page.getByText(pattern);
    const appeared = await locator.first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
    if (!appeared) {
        log(`No visible source matches pattern ${pattern} after waiting for the notebook source list`);
        return [];
    }
    const names = [];
    for (const el of await locator.all()) {
        if (!await el.isVisible().catch(() => false)) continue;
        const name = (await el.textContent({ timeout: ACTION_TIMEOUT_MS }).catch(() => null))?.trim();
        if (!name || !pattern.test(name) || names.includes(name)) continue;
        // Only real source rows (with a selection checkbox or "More" menu); ignores matches in toasts, tooltips or viewers.
        const inSourceRow = await el.locator(
            'xpath=ancestor::*[.//input[@type="checkbox"] or .//*[@role="checkbox"] or .//mat-checkbox or .//button[@aria-haspopup="menu"]][1]'
        ).count().catch(() => 0);
        if (inSourceRow > 0) names.push(name);
    }
    log(`Found ${names.length} source(s) matching ${pattern}${names.length ? ': ' + names.join(', ') : ''}`);
    return names;
}

async function listMatchingSources(page, patterns, log) {
    const matched = [];
    for (const pattern of patterns) {
        for (const name of await findMatchingSources(page, pattern, log)) {
            if (!matched.includes(name)) matched.push(name);
        }
    }
    return matched;
}

async function deleteSourceByName(page, name, log) {
    log(`Deleting existing source: "${name}"...`);
    await page.keyboard.press('Escape').catch(() => {});
    const sourceLabel = page.getByText(name, { exact: true }).first();
    await sourceLabel.waitFor({ state: 'visible', timeout: 10000 });
    await sourceLabel.hover({ timeout: ACTION_TIMEOUT_MS });

    // Supports EN & FR UI labels for the per-row "More" menu.
    const sourceRow = sourceLabel.locator(
        'xpath=ancestor::*[.//button[@aria-haspopup="menu"] or .//button[contains(@aria-label, "More") or contains(@aria-label, "Plus")]][1]'
    );
    await sourceRow
        .locator('button[aria-haspopup="menu"], button[aria-label*="More" i], button[aria-label*="Plus" i]')
        .first()
        .click({ timeout: 10000 });
    await page.getByRole('menuitem', { name: /Remove|Delete|Supprimer/i }).first().click({ timeout: 10000 });

    const confirmBtn = page.getByRole('dialog').getByRole('button', { name: /Delete|Remove|Supprimer/i }).first();
    if (await confirmBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await confirmBtn.click();
    }

    await sourceLabel.waitFor({ state: 'detached', timeout: 15000 })
        .catch(() => sourceLabel.waitFor({ state: 'hidden', timeout: 15000 }));
    // Let the list re-render and any dialog/menu animation finish before the next row.
    await page.getByRole('dialog').first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(500);
    log(`Deleted source "${name}".`);
}

async function uploadFile(page, filePath, log) {
    const fileName = path.basename(filePath);
    log(`Uploading "${fileName}"...`);
    await page.keyboard.press('Escape').catch(() => {});
    // Wait for the previous source to finish processing: the "Add source" button is disabled while the notebook indexes.
    const addButton = page.getByRole('button', { name: /Add source|Ajouter/i }).first();
    await addButton.waitFor({ state: 'visible', timeout: 10000 });
    await addButton.click({ timeout: 10000 });

    // Same approach as push-source.mjs: set the page's file input directly.
    const fileInput = page.locator('input[type="file"]').first();
    if (await fileInput.count() > 0) {
        await fileInput.setInputFiles(filePath, { timeout: 10000 });
    } else {
        const uploadOption = page.getByText(/Upload files?|Upload a file|Importer des fichiers?|Importer un fichier|Téléverser|Local files?|Fichiers? locaux?/i).first();
        const [chooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 10000 }),
            uploadOption.click({ timeout: 10000 }),
        ]);
        await chooser.setFiles(filePath);
    }

    await page.getByText(fileName, { exact: true }).first().waitFor({ timeout: 60000 });
    // Wait until the source is processed (progress indicators gone) before the next upload starts.
    await page.locator('[role="progressbar"]').first().waitFor({ state: 'hidden', timeout: 180000 }).catch(() => {});
    await addButton.waitFor({ state: 'visible', timeout: 180000 });
    await page.waitForTimeout(500);
    log(`Uploaded "${fileName}".`);
    return fileName;
}

/** Read-only: names of notebook sources matching `<filenameRoot>_*.<ext>`. */
export async function listSourcesToDelete({ chromium, profileDir, notebookId, baseUrl, filenameRoots, ext = 'txt', log = (_message) => {} }) {
    const roots = (Array.isArray(filenameRoots) ? filenameRoots : [filenameRoots]).map((r) => r.trim()).filter(Boolean);
    if (roots.length === 0) {
        throw new Error('At least one filename root is required.');
    }
    const patterns = roots.map((root) => buildPattern(root, ext));
    return withNotebookSession({
        chromium,
        profileDir,
        notebookUrl: getNotebookUrl(notebookId, baseUrl),
        log,
        action: (page) => listMatchingSources(page, patterns, log),
    });
}

export function writeSyncReport({ reportDir, notebookId, notebookUrl, sourcePath, removedFiles, addedFiles, dryRun }) {
    const suffix = dryRun ? '.simu' : '';
    const reportPath = path.join(reportDir, `notebook_${encodeURIComponent(String(notebookId).trim())}_update_report_${formatTimestamp()}.yaml${suffix}`);
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(reportPath, [
        `timestamp: ${JSON.stringify(new Date().toISOString())}`,
        `mode: ${JSON.stringify(dryRun ? 'simulation' : 'live')}`,
        `notebookId: ${JSON.stringify(String(notebookId).trim())}`,
        `notebookUrl: ${JSON.stringify(notebookUrl)}`,
        `sourcePath: ${JSON.stringify(sourcePath)}`,
        `removedFiles:${yamlList(removedFiles)}`,
        `addedFiles:${yamlList(addedFiles)}`,
        '',
    ].join('\n'), 'utf8');
    return reportPath;
}

/**
 * Deletes the notebook sources matching the files' filename root, uploads the files and writes a YAML
 * report in `<sourceDir>/notebook/`. With `dryRun`, the notebook is only read and nothing is changed.
 */
export async function runNotebookSync({ chromium, profileDir, notebookId, baseUrl, sourcePath, ext = 'txt', filenameRoot, dryRun = false, log = (_message) => {} }) {
    const resolvedSource = path.resolve(sourcePath);
    const filesToPush = listFilesToPush(resolvedSource, ext, filenameRoot);
    if (filesToPush.length === 0) {
        throw new Error(`No .${normalizeExt(ext)} files found in: ${sourcePath}`);
    }
    const roots = filenameRoot?.trim() ? [filenameRoot.trim()] : [...new Set(filesToPush.map(deriveFilenameRoot))];
    const patterns = roots.map((root) => buildPattern(root, ext));
    const notebookUrl = getNotebookUrl(notebookId, baseUrl);

    const { removedFiles, addedFiles } = await withNotebookSession({
        chromium,
        profileDir,
        notebookUrl,
        log,
        action: async (page) => {
            const toRemove = await listMatchingSources(page, patterns, log);
            log(`Sources to remove (${toRemove.length}):${toRemove.length ? '\n' + toRemove.map((n) => `  - ${n}`).join('\n') : ' (none)'}`);
            const removed = [];
            for (const name of toRemove.slice(0, MAX_DELETIONS)) {
                if (!dryRun) await deleteSourceByName(page, name, log);
                removed.push(name);
            }

            log(`Files to upload (${filesToPush.length}):\n${filesToPush.map((f) => `  - ${path.basename(f)}`).join('\n')}`);
            const added = [];
            for (const filePath of filesToPush) {
                if (dryRun) {
                    log(`[SIMULATION] Would upload "${path.basename(filePath)}".`);
                    added.push(path.basename(filePath));
                } else {
                    added.push(await uploadFile(page, filePath, log));
                }
            }
            return { removedFiles: removed, addedFiles: added };
        },
    });

    const sourceDir = fs.statSync(resolvedSource).isDirectory() ? resolvedSource : path.dirname(resolvedSource);
    const reportPath = writeSyncReport({
        reportDir: path.join(sourceDir, NOTEBOOK_REPORT_SUBDIR),
        notebookId,
        notebookUrl,
        sourcePath: resolvedSource,
        removedFiles,
        addedFiles,
        dryRun,
    });
    return { notebookId: String(notebookId).trim(), notebookUrl, sourcePath: resolvedSource, removedFiles, addedFiles, reportPath };
}
