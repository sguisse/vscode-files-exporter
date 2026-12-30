import { posix } from 'node:path';
import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments, type YAMLMap } from 'yaml';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import type { ModuleContext } from './module-key.util.ts';
import { plainSymbol } from './symbol.util.ts';

export interface DocumentAnalysis {
    readonly symbols: ParsedSymbol[];
    /** Text the chunks are cut from. */
    readonly content: string;
}

interface Entry {
    readonly name: string;
    readonly line: number;
}

const MAX_ENTRIES = 500;

// Inline `[x](path "title")`, reference `[x]: path`, and Mermaid `click Node "path"`
const FILE_LINKS = [
    /\]\([ \t]{0,10}<?([^()\s<>]{1,500})>?(?:[ \t]{1,10}"[^"\n]{0,200}")?[ \t]{0,10}\)/g,
    /^[ \t]{0,3}\[[^\]\n]{1,200}\]:[ \t]{1,10}<?([^\s<>]{1,500})>?/g,
    /^[ \t]{0,50}click[ \t]{1,10}[\w-]{1,100}[ \t]{1,10}(?:href[ \t]{1,10})?"([^"\n]{1,500})"/g
];

/** The linked file, relative to the source root. Null for URLs, anchors and paths leaving the source. */
function linkedFile(from: string, raw: string): string | null {
    const path = raw.split(/[?#]/)[0];
    if (!path || path.startsWith('/') || /^[a-z][a-z0-9+.-]{0,20}:/i.test(path)) {
        return null;
    }
    const target = posix.join(posix.dirname(from), path.replaceAll('%20', ' ')).replace(/\/$/, '');
    return target === '..' || target.startsWith('../') ? null : target;
}

/** Lines that are prose: a link shown in a code sample points nowhere. Mermaid blocks are diagrams. */
function proseLines(content: string): string[] {
    let fence: string | null = null;
    return content.split('\n').map((line) => {
        const marker = /^[ \t]{0,3}(```|~~~)[ \t]{0,10}([\w-]{0,30})/.exec(line);
        if (marker) {
            fence = fence === null ? marker[2] : null;
            return '';
        }
        if (fence !== null && fence !== 'mermaid') {
            return '';
        }
        return line.replace(/`[^`\n]{0,500}`/g, '');
    });
}

/** One symbol per document that links files of its source; only the link targets are kept as text. */
export function linkAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    const lines = proseLines(content);
    const found = lines.map((line, index) => FILE_LINKS
        .flatMap((pattern) => [...line.matchAll(pattern)])
        .flatMap((match) => linkedFile(context.relPath, match[1]) ?? [])
        .map((name) => ({ name, line: index + 1 })));
    const links = found.flat().slice(0, MAX_ENTRIES);
    if (links.length === 0) {
        return { symbols: [], content: '' };
    }
    const symbol = plainSymbol({ kind: 'file', name: context.relPath, defs: [], startLine: 1, endLine: lines.length });
    symbol.links.push(...links.map(({ name, line }) =>
        ({ key: `file:${context.sourceId}/${name}`, kind: 'DOCUMENTS', confidence: 2, line })));
    return { symbols: [symbol], content: found.map((entries) => entries.map((entry) => entry.name).join(' ')).join('\n') };
}

/** `PRICING_URL` also binds the Spring property `pricing.url`. */
function variableSymbol(context: ModuleContext, { name, line }: Entry): ParsedSymbol {
    const defs = [...new Set([name, name.toLowerCase().replaceAll('_', '.')])]
        .map((key) => `config:${context.sourceId}/${context.module}:${key}`);
    return plainSymbol({ kind: 'env', name, defs, startLine: line, endLine: line });
}

/** Keeps each name on its own line: values are never stored. */
function variables(content: string, entries: readonly Entry[], context: ModuleContext): DocumentAnalysis {
    const names = content.split('\n').map(() => '');
    const kept = entries.slice(0, MAX_ENTRIES);
    kept.forEach((entry) => {
        names[entry.line - 1] = `${names[entry.line - 1]} ${entry.name}`.trim();
    });
    return { symbols: kept.map((entry) => variableSymbol(context, entry)), content: names.join('\n') };
}

const ENV_BLOCK = /^[ \t]{0,100}"?(env|environment|environment_variables|env_vars|app_settings)"?[ \t]{0,20}[=:]?[ \t]{0,20}(jsonencode\()?[{[]/;
const HCL_KEY = /(?:^|[{,])[ \t]{0,100}"?([A-Z][A-Z0-9_]{1,100})"?[ \t]{0,20}[=:]/g;
const HCL_NAME = /(?:^|[{, \t])"?name"?[ \t]{0,20}[=:][ \t]{0,20}"([A-Z][A-Z0-9_]{1,100})"/g;

const depthChange = (line: string): number => (line.match(/[{[]/g)?.length ?? 0) - (line.match(/[}\]]/g)?.length ?? 0);

// ponytail: a line scanner, not an HCL parser: heredocs and computed names are missed
export function terraformAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    const entries: Entry[] = [];
    let depth = 0;
    let envDepth: number | null = null;
    content.split('\n').forEach((raw, index) => {
        const line = raw.replace(/("(?:[^"\\\n]|\\.){0,2000}")|(?:#|\/\/).{0,2000}/g, (_, text: string) => text ?? '');
        if (envDepth === null && ENV_BLOCK.test(line)) {
            envDepth = depth;
        }
        if (envDepth !== null) {
            const found = [...line.matchAll(HCL_KEY), ...line.matchAll(HCL_NAME)];
            entries.push(...found.map((match) => ({ name: match[1], line: index + 1 })));
        }
        depth += depthChange(line.replace(/"(?:[^"\\\n]|\\.){0,2000}"/g, '""'));
        if (envDepth !== null && depth <= envDepth) {
            envDepth = null;
        }
    });
    return variables(content, entries, context);
}

function scalarEntry(node: unknown, lines: LineCounter): Entry[] {
    return isScalar(node) && typeof node.value === 'string' && node.range
        ? [{ name: node.value, line: lines.linePos(node.range[0]).line }]
        : [];
}

/** `env: [{ name }]` at any depth of a manifest. */
function containerVariables(node: unknown, lines: LineCounter): Entry[] {
    if (isSeq(node)) {
        return node.items.flatMap((item) => containerVariables(item, lines));
    }
    if (!isMap(node)) {
        return [];
    }
    return node.items.flatMap((pair) => {
        if (isScalar(pair.key) && pair.key.value === 'env' && isSeq(pair.value)) {
            return pair.value.items.flatMap((item) => isMap(item) ? scalarEntry(item.get('name', true), lines) : []);
        }
        return containerVariables(pair.value, lines);
    });
}

/** Key names of a ConfigMap or Secret, which containers receive as variables. */
function mapKeys(manifest: YAMLMap, lines: LineCounter): Entry[] {
    if (!/^(ConfigMap|Secret)$/.test(String(manifest.get('kind')))) {
        return [];
    }
    return ['data', 'stringData'].flatMap((section) => {
        const data = manifest.get(section);
        return isMap(data) ? data.items.flatMap((pair) => scalarEntry(pair.key, lines)) : [];
    });
}

export function kubernetesAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    const lines = new LineCounter();
    const entries = [...parseAllDocuments(content, { lineCounter: lines })].flatMap((document) => {
        const manifest = 'contents' in document ? document.contents : null;
        return isMap(manifest) ? [...containerVariables(manifest, lines), ...mapKeys(manifest, lines)] : [];
    });
    return variables(content, entries, context);
}
