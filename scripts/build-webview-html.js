// scripts/build-webview-html.js
const fs = require('fs');
const path = require('path');

const WEBVIEW_DIR = path.resolve(__dirname, '../src/webview');
const TEMPLATE_PATH = path.join(WEBVIEW_DIR, 'webview.template.html');
const OUTPUT_PATH = path.join(WEBVIEW_DIR, 'webview.html');
const INCLUDE_REGEX = /^([ \t]*)<!--\s*@include\s+([^\s]+)\s*-->$/gm;

function resolveIncludes(filePath, stack = new Set(), dependencies = new Set(), isDev = false) {
    const absPath = path.resolve(filePath);

    if (stack.has(absPath)) {
        throw new Error(`Circular @include detected: ${[...stack, absPath].join(' -> ')}`);
    }
    if (!fs.existsSync(absPath)) {
        throw new Error(`Included partial not found: ${absPath}`);
    }

    dependencies.add(absPath);
    stack.add(absPath);

    const raw = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
    const dir = path.dirname(absPath);

    const resolved = raw.replace(INCLUDE_REGEX, (_match, indent, relTarget) => {
        const targetPath = path.resolve(dir, relTarget);
        const childContent = resolveIncludes(targetPath, stack, dependencies, isDev);
        const trimmedChild = childContent.replace(/\n+$/, '');
        const indented = trimmedChild
            .split('\n')
            .map((line) => (line.length > 0 ? `${indent}${line}` : line))
            .join('\n');

        if (!isDev) {
            return indented;
        }
        const label = path.relative(WEBVIEW_DIR, targetPath).replace(/\\/g, '/');
        return `${indent}<!-- BEGIN: ${label} -->\n${indented}\n${indent}<!-- END: ${label} -->`;
    });

    stack.delete(absPath);
    return resolved;
}

function buildWebviewHtml({ isDev = false } = {}) {
    const dependencies = new Set();
    const body = resolveIncludes(TEMPLATE_PATH, new Set(), dependencies, isDev);
    const banner = [
        '<!-- ========================================================================== -->',
        '<!-- AUTO-GENERATED FILE — DO NOT MODIFY DIRECTLY!                              -->',
        '<!-- Any manual changes made to this file will be overwritten on next build.    -->',
        '<!--                                                                            -->',
        '<!-- Edit the source template and partials instead:                             -->',
        '<!--   - src/webview/webview.template.html                                      -->',
        '<!--   - src/webview/components/webview/**                                      -->',
        '<!--                                                                            -->',
        '<!-- Rebuild via: npm run build:webview (or npm run compile / npm run package)  -->',
        '<!-- ========================================================================== -->',
        ''
    ].join('\n');
    const finalHtml = `${banner}${body}`;

    const previous = fs.existsSync(OUTPUT_PATH) ? fs.readFileSync(OUTPUT_PATH, 'utf8') : null;
    if (previous !== finalHtml) {
        fs.writeFileSync(OUTPUT_PATH, finalHtml, 'utf8');
        console.log(`[webview-html] Built ${path.relative(process.cwd(), OUTPUT_PATH)} (${dependencies.size} files)`);
    }

    return { outputPath: OUTPUT_PATH, dependencies: [...dependencies] };
}

if (require.main === module) {
    const isDev = process.argv.includes('--dev');
    const isWatch = process.argv.includes('--watch');

    buildWebviewHtml({ isDev });

    if (isWatch) {
        let timer = null;
        console.log(`[webview-html] Watching ${WEBVIEW_DIR}...`);
        fs.watch(WEBVIEW_DIR, { recursive: true }, (_event, filename) => {
            if (!filename || filename === 'webview.html' || !filename.endsWith('.html')) {
                return;
            }
            clearTimeout(timer);
            timer = setTimeout(() => {
                try {
                    buildWebviewHtml({ isDev });
                } catch (err) {
                    console.error(`[webview-html] Build error: ${err.message}`);
                }
            }, 80);
        });
    }
}