// Shared Gemini Notebook sync logic. Bundled by the extension and copied into notebook_autonomous_sync.zip.
// Keep this module free of VS Code and Playwright imports: callers inject `chromium`.
import fs from 'fs';
import os from 'os';
import path from 'path';

export const NOTEBOOK_REPORT_SUBDIR = 'notebook';
export const NOTEBOOK_DEBUG_SUBDIR = 'debug';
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

function resolveDebugDir(sourcePath) {
    if (!sourcePath) return undefined;
    const resolved = path.resolve(sourcePath);
    const baseDir = fs.existsSync(resolved) && fs.statSync(resolved).isFile()
        ? path.dirname(resolved)
        : resolved;
    return path.join(baseDir, NOTEBOOK_REPORT_SUBDIR, NOTEBOOK_DEBUG_SUBDIR);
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

function isGoogleAuthUrl(rawUrl) {
    try {
        const url = new URL(rawUrl);
        return /(^|\.)accounts\.google\.com$/i.test(url.hostname) || /\/signin/i.test(url.pathname);
    } catch {
        return false;
    }
}

async function saveDebugScreenshot(page, debugDir) {
    try {
        const dir = debugDir || path.join(os.tmpdir(), 'files-exporter-notebook-debug');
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
export async function withNotebookSession({ chromium, profileDir, notebookUrl, debugDir, headless = false, signal = /** @type {AbortSignal | undefined} */ (undefined), log = (_message) => {}, action, _authRetry = false }) {
    await fs.promises.mkdir(profileDir, { recursive: true });
    log(`Opening notebook ${notebookUrl} (complete the SSO login in Chrome if prompted)...`);
    // Omit --enable-automation and --disable-blink-features to avoid Google SSO blocks and Chrome's unsupported-flag banner.
    let context;
    try {
        context = await chromium.launchPersistentContext(profileDir, {
            channel: 'chrome',
            headless,
            chromiumSandbox: true,
            ignoreDefaultArgs: ['--enable-automation'],
        });
    } catch (err) {
        if (signal?.aborted) throw new Error('Stopped by user.');
        if (/ProcessSingleton|SingletonLock/i.test(String(err?.message))) {
            throw new Error(`The Notebook Chrome profile is in use: ${profileDir}. Stop the other Notebook sync or simulation, including in other VS Code windows, then retry. Do not remove the profile lock while Chrome is running.`, { cause: err });
        }
        throw err;
    }
    let deadlineTimer;
    let onAbort;
    let contextClosed = false;
    try {
        const stopped = new Promise((_, reject) => {
            onAbort = () => reject(new Error('Stopped by user.'));
            if (signal?.aborted) onAbort();
            else signal?.addEventListener('abort', onAbort, { once: true });
        });
        const page = await Promise.race([
            (async () => {
                // Hides navigator.webdriver for Google SSO without triggering Chrome's unsupported-flag banner.
                await context.addInitScript(() => {
                    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                });
                context.setDefaultTimeout(ACTION_TIMEOUT_MS);
                const firstPage = context.pages()[0] || await context.newPage();
                await firstPage.goto(notebookUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
                if (headless && !_authRetry) {
                    await firstPage.waitForTimeout(1500);
                    if (isGoogleAuthUrl(firstPage.url())) {
                        const authErr = new Error('AUTH_REQUIRED');
                        authErr.code = 'AUTH_REQUIRED';
                        throw authErr;
                    }
                }
                log(headless
                    ? 'Waiting for the notebook. If sign-in is required, disable Headless Sync and sign in first.'
                    : 'If Google asks you to sign in, complete it in the Chrome window and keep it open (waiting up to 5 minutes)...');
                const found = await waitForNotebookPage(context, new URL(notebookUrl));
                await found.waitForLoadState('domcontentloaded').catch(() => {});
                return found;
            })(),
            stopped,
        ]);
        if (signal?.aborted) throw new Error('Stopped by user.');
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
            return await Promise.race([action(page), deadline, stopped]);
        } catch (err) {
            if (signal?.aborted) throw new Error('Stopped by user.');
            const debugPath = await saveDebugScreenshot(page, debugDir);
            throw new Error(`${err.message}${debugPath ? ` (page screenshot: ${debugPath})` : ''}`);
        }
    } catch (err) {
        if (err && err.code === 'AUTH_REQUIRED' && headless && !_authRetry) {
            log('Google authentication required in headless mode; switching automatically to visible Chrome window...');
            contextClosed = true;
            await context.close().catch(() => {});
            return withNotebookSession({ chromium, profileDir, notebookUrl, debugDir, headless: false, signal, log, action, _authRetry: true });
        }
        throw err;
    } finally {
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(deadlineTimer);
        if (!contextClosed) {
            await context.close();
        }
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

    let confirmBtn = null;
    const confirmDeadline = Date.now() + 15000;
    while (Date.now() < confirmDeadline && !confirmBtn) {
        for (const dialog of await page.getByRole('dialog').all()) {
            if (!await dialog.isVisible().catch(() => false)) continue;
            const button = dialog.getByRole('button', {
                name: /Delete|Remove|Supprimer|Confirm|Confirmer|Continue|Continuer/i
            }).first();
            if (await button.isVisible({ timeout: 500 }).catch(() => false)
                && await button.isEnabled({ timeout: 500 }).catch(() => false)) {
                confirmBtn = button;
                break;
            }
        }
        if (!confirmBtn) await page.waitForTimeout(250);
    }

    if (!confirmBtn) {
        throw new Error(`Deletion confirmation did not appear for "${name}" within 15 seconds.`);
    }
    await confirmBtn.click({ timeout: 10000 });

    let removed = false;
    try {
        await sourceLabel.waitFor({ state: 'detached', timeout: 30000 });
        removed = true;
    } catch {
        removed = !(await sourceLabel.isVisible({ timeout: 1000 }).catch(() => true));
    }
    if (!removed) {
        throw new Error(`Source "${name}" remained visible after clicking the deletion confirmation.`);
    }
    // Let the list re-render and any dialog/menu animation finish before the next row.
    await page.getByRole('dialog').first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1500);
    log(`Deleted source "${name}".`);
}

async function uploadFile(page, filePath, log) {
    const fileName = path.basename(filePath);
    log(`Uploading "${fileName}"...`);
    await page.keyboard.press('Escape').catch(() => {});

    // Wait for "Add source" button to be visible and enabled.
    const addButton = page.getByRole('button', { name: /Add source|Ajouter/i }).first();
    await addButton.waitFor({ state: 'visible', timeout: 15000 });
    await addButton.click({ timeout: 10000 });

    // Wait for the upload dialog to render before looking for the file input.
    const dialog = page.getByRole('dialog').first();
    await dialog.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});

    const scope = (await dialog.isVisible().catch(() => false)) ? dialog : page;
    const fileInput = scope.locator('input[type="file"]').first();

    // Wait briefly for an embedded <input type="file"> before falling back to filechooser.
    const hasFileInput = await fileInput
        .waitFor({ state: 'attached', timeout: 3000 })
        .then(() => true, () => false);

    if (hasFileInput) {
        await fileInput.setInputFiles(filePath, { timeout: 10000 });
    } else {
        const uploadOption = scope
            .getByText(/Upload files?|Upload a file|Choose file|Importer des fichiers?|Importer un fichier|Téléverser|Sélectionner|Local files?|Fichiers? locaux?/i)
            .first();
        const [chooser] = await Promise.all([
            page.waitForEvent('filechooser', { timeout: 10000 }),
            uploadOption.click({ timeout: 10000 }),
        ]);
        await chooser.setFiles(filePath);
    }

    // Wait for the upload dialog to close automatically (or dismiss it if it stays open).
    await dialog.waitFor({ state: 'hidden', timeout: 15000 }).catch(async () => {
        await page.keyboard.press('Escape').catch(() => {});
    });

    // Wait for the uploaded file to appear in the Sources list.
    const sourceLabel = page.getByText(fileName, { exact: true }).first();
    await sourceLabel.waitFor({ state: 'visible', timeout: 60000 });

    // Wait ONLY for the spinner inside THIS source's row to disappear (not the global quota progressbar).
    const sourceRow = sourceLabel.locator(
        'xpath=ancestor::*[.//input[@type="checkbox"] or .//*[@role="checkbox"] or .//mat-checkbox or .//button[@aria-haspopup="menu"] or .//*[@role="progressbar"]][1]'
    );
    const rowSpinner = sourceRow.locator('[role="progressbar"], mat-spinner, mat-progress-spinner').first();
    if (await rowSpinner.isVisible({ timeout: 2000 }).catch(() => false)) {
        await rowSpinner.waitFor({ state: 'hidden', timeout: 120000 });
    }

    await page.waitForTimeout(500);
    log(`Uploaded "${fileName}".`);
    return fileName;
}

/** Read-only: names of notebook sources matching `<filenameRoot>_*.<ext>`. */
export async function listSourcesToDelete({ chromium, profileDir, notebookId, baseUrl, filenameRoots, ext = 'txt', sourcePath, headless = false, signal = /** @type {AbortSignal | undefined} */ (undefined), log = (_message) => {} }) {
    const roots = (Array.isArray(filenameRoots) ? filenameRoots : [filenameRoots]).map((r) => r.trim()).filter(Boolean);
    if (roots.length === 0) {
        throw new Error('At least one filename root is required.');
    }
    const patterns = roots.map((root) => buildPattern(root, ext));
    return withNotebookSession({
        chromium,
        profileDir,
        notebookUrl: getNotebookUrl(notebookId, baseUrl),
        debugDir: resolveDebugDir(sourcePath),
        headless,
        signal,
        log,
        action: async (page) => {
            const sources = await listMatchingSources(page, patterns, log);
            if (signal?.aborted) throw new Error('Stopped by user.');
            return sources;
        },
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
 * report in `<sourceDir>/notebook/`. Debug screenshots on error are written to `<sourceDir>/notebook/debug/`.
 * With `dryRun`, the notebook is only read and nothing is changed.
 */
export async function runNotebookSync({ chromium, profileDir, notebookId, baseUrl, sourcePath, ext = 'txt', filenameRoot, dryRun = false, headless = false, log = (_message) => {}, onEvent = (_event) => {}, signal = /** @type {AbortSignal | undefined} */ (undefined) }) {
    const throwIfStopped = () => {
        if (signal?.aborted) throw new Error('Stopped by user.');
    };
    const resolvedSource = path.resolve(sourcePath);
    const filesToPush = listFilesToPush(resolvedSource, ext, filenameRoot);
    if (filesToPush.length === 0) {
        throw new Error(`No .${normalizeExt(ext)} files found in: ${sourcePath}`);
    }
    const sourceDir = fs.statSync(resolvedSource).isDirectory() ? resolvedSource : path.dirname(resolvedSource);
    const reportDir = path.join(sourceDir, NOTEBOOK_REPORT_SUBDIR);
    const debugDir = path.join(reportDir, NOTEBOOK_DEBUG_SUBDIR);

    const roots = filenameRoot?.trim() ? [filenameRoot.trim()] : [...new Set(filesToPush.map(deriveFilenameRoot))];
    const patterns = roots.map((root) => buildPattern(root, ext));
    const notebookUrl = getNotebookUrl(notebookId, baseUrl);

    const { removedFiles, addedFiles } = await withNotebookSession({
        chromium,
        profileDir,
        notebookUrl,
        debugDir,
        headless,
        signal,
        log,
        action: async (page) => {
            const toRemove = (await listMatchingSources(page, patterns, log)).slice(0, MAX_DELETIONS);
            throwIfStopped();
            const toUpload = filesToPush.map((f) => path.basename(f));
            log(`Sources to remove (${toRemove.length}):${toRemove.length ? '\n' + toRemove.map((n) => `  - ${n}`).join('\n') : ' (none)'}`);
            onEvent({ type: 'plan', remove: toRemove, upload: toUpload });

            const removed = [];
            for (const name of toRemove) {
                throwIfStopped();
                if (!dryRun) await deleteSourceByName(page, name, log);
                throwIfStopped();
                removed.push(name);
                if (!dryRun) onEvent({ type: 'removed', name });
            }

            log(`Files to upload (${filesToPush.length}):\n${filesToPush.map((f) => `  - ${path.basename(f)}`).join('\n')}`);
            const added = [];
            for (const filePath of filesToPush) {
                throwIfStopped();
                if (dryRun) {
                    log(`[SIMULATION] Would upload "${path.basename(filePath)}".`);
                    added.push(path.basename(filePath));
                } else {
                    added.push(await uploadFile(page, filePath, log));
                    throwIfStopped();
                    onEvent({ type: 'uploaded', name: path.basename(filePath) });
                }
            }
            return { removedFiles: removed, addedFiles: added };
        },
    });

    throwIfStopped();
    const reportPath = writeSyncReport({
        reportDir,
        notebookId,
        notebookUrl,
        sourcePath: resolvedSource,
        removedFiles,
        addedFiles,
        dryRun,
    });
    return { notebookId: String(notebookId).trim(), notebookUrl, sourcePath: resolvedSource, removedFiles, addedFiles, reportPath };
}
