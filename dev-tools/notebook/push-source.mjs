import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

function getUsageText() {
  return [
    'Usage:',
    '  node push-source.mjs --notebook <notebookID> --source <file_or_dir_path> [options]',
    '',
    'Required parameters:',
    '  -n, --notebook <id>          Target Gemini Notebook ID (e.g. a1b2c3d4-e5f6-7890)',
    '  -s, --source <path>          Path to a single file or a directory of files to push',
    '',
    'Optional parameters:',
    '  -r, --filenameRoot <root>    Filename root for the <filenameRoot>_*.<ext> delete pattern',
    '                               (defaults to the prefix before the last "_" in each filename)',
    '  -e, --ext <extension>        Target file extension without or with leading dot (default: txt)',
    '      --reportDir <dir>        Directory where the YAML report is saved',
    '                               (defaults to the --source directory)',
    '      --dry-run                Simulation mode: read-only access to the notebook, no delete/upload,',
    '                               and report saved with ".simu" extension',
    '      --headless               Run Chrome in headless mode (after initial SSO login)',
    '  -h, --help                   Display this help message and exit',
    '',
    'Examples:',
    '  1. Push a single file (auto-derived filenameRoot, default .txt extension):',
    '     node push-source.mjs -n a1b2c3d4-e5f6-7890 -s ./exports/architecture_2026-12-08.txt',
    '',
    '  2. Push all .txt files in a directory:',
    '     node push-source.mjs --notebook a1b2c3d4-e5f6-7890 --source ./exports/',
    '',
    '  3. Push with an explicit filenameRoot and custom extension in headless mode:',
    '     node push-source.mjs -n a1b2c3d4-e5f6-7890 -s ./docs/ --filenameRoot adr -e md --headless',
    '',
    '  4. Run in simulation (read-only) mode:',
    '     node push-source.mjs -n a1b2c3d4-e5f6-7890 -s ./exports/ --dry-run',
  ].join('\n');
}

function printUsageAndExit(errorMessage = null) {
  if (errorMessage) {
    console.error(`Error: ${errorMessage}\n`);
    console.error(getUsageText());
    process.exit(1);
  }
  console.log(getUsageText());
  process.exit(0);
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      notebook: { type: 'string', short: 'n' },
      source: { type: 'string', short: 's' },
      filenameRoot: { type: 'string', short: 'r' },
      ext: { type: 'string', short: 'e', default: 'txt' },
      reportDir: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      headless: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }));
} catch (err) {
  printUsageAndExit(err.message);
}

if (values.help) {
  printUsageAndExit();
}

if (!values.notebook?.trim()) {
  printUsageAndExit('The --notebook (-n) parameter is required.');
}
if (!values.source?.trim()) {
  printUsageAndExit('The --source (-s) parameter is required.');
}

const NOTEBOOK_ID = values.notebook.trim();
const NOTEBOOK_URL = `https://notebook.google.com/notebook/${NOTEBOOK_ID}`;
const SOURCE_PATH = path.resolve(values.source);
const EXT = values.ext.replace(/^\./, '').toLowerCase();
const FORCED_FILENAME_ROOT = values.filenameRoot?.trim() || null;
const DRY_RUN = Boolean(values['dry-run']);

if (!fs.existsSync(SOURCE_PATH)) {
  printUsageAndExit(`Source path does not exist: ${SOURCE_PATH}`);
}

const SOURCE_STAT = fs.statSync(SOURCE_PATH);
const DEFAULT_REPORT_DIR = SOURCE_STAT.isDirectory()
  ? SOURCE_PATH
  : path.dirname(SOURCE_PATH);
const REPORT_DIR = values.reportDir?.trim()
  ? path.resolve(values.reportDir.trim())
  : DEFAULT_REPORT_DIR;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deriveFilenameRoot(filePath) {
  const stem = path.parse(filePath).name; // e.g. "architecture_2026-12-08"
  const lastUnderscore = stem.lastIndexOf('_');
  return lastUnderscore > 0 ? stem.slice(0, lastUnderscore) : stem;
}

function buildPattern(filenameRoot, ext) {
  return new RegExp(`^${escapeRegex(filenameRoot)}_.*\\.${escapeRegex(ext)}$`, 'i');
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

function yamlScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value);
  }
  return JSON.stringify(String(value));
}

function yamlStringList(items) {
  if (!items.length) {
    return ' []';
  }
  return '\n' + items.map((item) => `  - ${yamlScalar(item)}`).join('\n');
}

function buildYamlReport({ timestampIso, dryRun, notebookId, notebookUrl, sourcePath, removedFiles, addedFiles }) {
  return [
    `timestamp: ${yamlScalar(timestampIso)}`,
    `mode: ${yamlScalar(dryRun ? 'simulation' : 'live')}`,
    `dryRun: ${yamlScalar(dryRun)}`,
    `notebookId: ${yamlScalar(notebookId)}`,
    `notebookUrl: ${yamlScalar(notebookUrl)}`,
    `sourcePath: ${yamlScalar(sourcePath)}`,
    `removedFiles:${yamlStringList(removedFiles)}`,
    `addedFiles:${yamlStringList(addedFiles)}`,
    '',
  ].join('\n');
}

function writeReport(reportData) {
  const stamp = formatTimestamp();
  const baseFilename = `notebook_${NOTEBOOK_ID}_update_report_${stamp}.yaml`;
  const reportFilename = DRY_RUN ? `${baseFilename}.simu` : baseFilename;
  const reportPath = path.join(REPORT_DIR, reportFilename);

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(reportPath, buildYamlReport(reportData), 'utf8');
  return reportPath;
}

/**
 * Resolves the list of files to push from a single file or a directory.
 */
function resolveFilesToPush(sourcePath, ext, forcedFilenameRoot) {
  if (SOURCE_STAT.isFile()) {
    return [sourcePath];
  }

  if (SOURCE_STAT.isDirectory()) {
    const extSuffix = `.${ext}`;
    const rootFilter = forcedFilenameRoot ? buildPattern(forcedFilenameRoot, ext) : null;

    return fs
      .readdirSync(sourcePath, { withFileTypes: true })
      .filter((entry) => {
        if (!entry.isFile()) return false;
        const lower = entry.name.toLowerCase();
        if (!lower.endsWith(extSuffix)) return false;
        return rootFilter ? rootFilter.test(entry.name) : true;
      })
      .map((entry) => path.join(sourcePath, entry.name))
      .sort();
  }

  return [];
}

/**
 * Read-only scan used in --dry-run mode to list sources matching <filenameRoot>_*.<ext>.
 */
async function findMatchingSourcesReadOnly(page, pattern) {
  await page.waitForLoadState('networkidle').catch(() => {});

  const locator = page.getByText(pattern);
  const firstVisible = await locator.first().isVisible({ timeout: 3000 }).catch(() => false);
  if (!firstVisible) {
    console.log(`[DRY-RUN] No existing sources match pattern ${pattern}`);
    return [];
  }

  const elements = await locator.all();
  const matchedNames = [];

  for (const el of elements) {
    if (await el.isVisible().catch(() => false)) {
      const name = (await el.textContent())?.trim();
      if (name && pattern.test(name) && !matchedNames.includes(name)) {
        matchedNames.push(name);
        console.log(`[DRY-RUN] Would remove existing source: "${name}"`);
      }
    }
  }

  return matchedNames;
}

/**
 * Deletes all existing notebook sources matching <filenameRoot>_*.<ext>.
 * Returns the list of deleted source names.
 */
async function deleteMatchingSources(page, pattern) {
  await page.waitForLoadState('networkidle').catch(() => {});

  const maxDeletions = 50;
  const deletedNames = [];

  for (let attempt = 0; attempt < maxDeletions; attempt++) {
    const sourceLabel = page.getByText(pattern).first();

    if (!(await sourceLabel.isVisible({ timeout: 3000 }).catch(() => false))) {
      if (deletedNames.length === 0) {
        console.log(`No existing sources match pattern ${pattern}`);
      }
      return deletedNames;
    }

    const matchedName = (await sourceLabel.textContent())?.trim() || '';
    console.log(`Deleting existing source: "${matchedName}"...`);

    // 1. Hover over the source row to reveal the options menu button
    await sourceLabel.hover();

    // 2. Click the "More" options button for this row (supports EN & FR UI labels)
    const sourceRow = sourceLabel.locator(
      'xpath=ancestor::*[.//button[@aria-haspopup="menu"] or .//button[contains(@aria-label, "More") or contains(@aria-label, "Plus")]][1]'
    );
    const moreButton = sourceRow
      .locator('button[aria-haspopup="menu"], button[aria-label*="More" i], button[aria-label*="Plus" i]')
      .first();

    await moreButton.click();

    // 3. Click "Remove" / "Delete" in the dropdown menu
    await page
      .getByRole('menuitem', { name: /Remove|Delete|Supprimer/i })
      .first()
      .click();

    // 4. Confirm deletion in the modal dialog
    const confirmBtn = page
      .getByRole('dialog')
      .getByRole('button', { name: /Delete|Remove|Supprimer/i })
      .first();

    if (await confirmBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await confirmBtn.click();
    }

    // 5. Wait until the deleted source is removed from the DOM
    const exactTarget = page.getByText(matchedName, { exact: true }).first();
    await exactTarget.waitFor({ state: 'detached', timeout: 15000 }).catch(async () => {
      await exactTarget.waitFor({ state: 'hidden', timeout: 15000 });
    });

    deletedNames.push(matchedName);
    console.log(`Deleted source "${matchedName}".`);
  }

  return deletedNames;
}

/**
 * Uploads a single local file into the notebook and returns its filename.
 */
async function uploadFile(page, filePath) {
  const fileName = path.basename(filePath);
  console.log(`Uploading "${fileName}"...`);

  await page.getByRole('button', { name: /Add source|Ajouter/i }).first().click();

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles(filePath);

  await page.getByText(fileName, { exact: true }).first().waitFor({ timeout: 30000 });
  console.log(`Uploaded source "${fileName}" successfully.`);
  return fileName;
}

function printSummary({ notebookUrl, removedFiles, addedFiles, reportPath, dryRun }) {
  const header = dryRun
    ? '=== Update Summary (SIMULATION / DRY-RUN) ==='
    : '=== Update Summary ===';

  console.log(`\n${header}`);
  console.log(`Notebook URL: ${notebookUrl}`);

  console.log(dryRun ? `\nFiles to remove (${removedFiles.length}):` : `\nRemoved files (${removedFiles.length}):`);
  if (removedFiles.length === 0) {
    console.log('  (none)');
  } else {
    removedFiles.forEach((file) => console.log(`  - ${file}`));
  }

  console.log(dryRun ? `\nFiles to add (${addedFiles.length}):` : `\nSuccessfully added files (${addedFiles.length}):`);
  if (addedFiles.length === 0) {
    console.log('  (none)');
  } else {
    addedFiles.forEach((file) => console.log(`  - ${file}`));
  }

  console.log(`\nYAML report saved to: ${reportPath}`);
}

async function run() {
  const filesToPush = resolveFilesToPush(SOURCE_PATH, EXT, FORCED_FILENAME_ROOT);

  if (filesToPush.length === 0) {
    console.error(`No .${EXT} files found in: ${SOURCE_PATH}`);
    process.exit(1);
  }

  const filenameRootsToDelete = FORCED_FILENAME_ROOT
    ? [FORCED_FILENAME_ROOT]
    : [...new Set(filesToPush.map(deriveFilenameRoot))];

  const patternsToDelete = filenameRootsToDelete.map((filenameRoot) =>
    buildPattern(filenameRoot, EXT)
  );

  if (DRY_RUN) {
    console.log('[DRY-RUN] Simulation mode enabled: notebook will be accessed in read-only mode.');
  }
  console.log(`Target notebook: ${NOTEBOOK_URL}`);
  console.log(`Files to push (${filesToPush.length}): ${filesToPush.map((f) => path.basename(f)).join(', ')}`);
  console.log(`Delete patterns: ${patternsToDelete.map(String).join(', ')}`);

  const removedFiles = [];
  const addedFiles = [];

  const context = await chromium.launchPersistentContext('./chrome-sso-profile', {
    channel: 'chrome',
    headless: values.headless,
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(NOTEBOOK_URL, { waitUntil: 'domcontentloaded' });

    // 1. Wait for SSO login redirect to finish if needed
    await page.waitForURL(`**/notebook/${NOTEBOOK_ID}**`, { timeout: 120000 });

    // 2. Pass 1 (Cancel): scan (dry-run) or delete (live) matching previous versions
    for (const pattern of patternsToDelete) {
      const matched = DRY_RUN
        ? await findMatchingSourcesReadOnly(page, pattern)
        : await deleteMatchingSources(page, pattern);

      for (const name of matched) {
        if (!removedFiles.includes(name)) {
          removedFiles.push(name);
        }
      }
    }

    // 3. Pass 2 (Replace): record (dry-run) or upload (live) new files
    for (const filePath of filesToPush) {
      if (DRY_RUN) {
        const fileName = path.basename(filePath);
        console.log(`[DRY-RUN] Would upload source: "${fileName}"`);
        addedFiles.push(fileName);
      } else {
        const uploadedName = await uploadFile(page, filePath);
        addedFiles.push(uploadedName);
      }
    }
  } finally {
    await context.close();
  }

  const reportPath = writeReport({
    timestampIso: new Date().toISOString(),
    dryRun: DRY_RUN,
    notebookId: NOTEBOOK_ID,
    notebookUrl: NOTEBOOK_URL,
    sourcePath: SOURCE_PATH,
    removedFiles,
    addedFiles,
  });

  printSummary({
    notebookUrl: NOTEBOOK_URL,
    removedFiles,
    addedFiles,
    reportPath,
    dryRun: DRY_RUN,
  });
}

run().catch((err) => {
  console.error('Update failed:', err);
  process.exit(1);
});
