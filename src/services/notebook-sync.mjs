#!/usr/bin/env node
// Standalone Notebook Auto Sync CLI, packaged with notebook-core.mjs into notebook_autonomous_sync.zip.
import path from 'path';
import { parseArgs } from 'util';
import { runNotebookSync } from './notebook-core.mjs';

const { values } = parseArgs({
    options: {
        notebook: { type: 'string' },
        'base-url': { type: 'string' },
        source: { type: 'string' },
        'filename-root': { type: 'string' },
        ext: { type: 'string', default: 'txt' },
        'profile-dir': { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        headless: { type: 'boolean', default: false },
    },
    strict: true,
});

const fail = (message) => {
    console.error(`Error: ${message}`);
    process.exit(1);
};

for (const key of ['notebook', 'base-url', 'source', 'filename-root', 'profile-dir']) {
    if (!values[key]?.trim()) fail(`--${key} is required.`);
}

let chromium;
try {
    ({ chromium } = await import('playwright-core'));
} catch (err) {
    fail(`playwright-core is not installed. Run "npm install" in this folder. (${err.message})`);
}

try {
    const result = await runNotebookSync({
        chromium,
        profileDir: path.resolve(values['profile-dir']),
        notebookId: values.notebook,
        baseUrl: values['base-url'],
        sourcePath: values.source,
        ext: values.ext,
        filenameRoot: values['filename-root'],
        dryRun: values['dry-run'],
        headless: values.headless,
        log: (message) => console.log(message),
    });
    console.log(`\nReport saved to: ${result.reportPath}`);
} catch (err) {
    fail(err.message);
}
