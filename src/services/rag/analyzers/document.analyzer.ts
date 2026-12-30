import { isMap, isScalar, LineCounter, parseDocument, type Pair, type YAMLMap } from 'yaml';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { HTTP_METHODS, normalizePath, tableKey } from './facts.util.ts';
import { kubernetesAnalysis, linkAnalysis, terraformAnalysis, type DocumentAnalysis } from './infra.analyzer.ts';
import type { ModuleContext } from './module-key.util.ts';
import { plainSymbol } from './symbol.util.ts';

const CONFIG_NAME = /^((application|bootstrap|values)(-[\w.]+)?\.(ya?ml|properties)|config\.(ya?ml|json))$/i;
const OPENAPI_HEAD = /^\s*["']?(openapi|swagger)["']?\s*:/m;
const ASYNCAPI_HEAD = /^[ \t]{0,20}["']?asyncapi["']?[ \t]{0,20}:/m;
const MANIFEST_HEAD = /^apiVersion:[ \t]{0,20}\S/m;
const KIND_HEAD = /^kind:[ \t]{0,20}\S/m;
const MAX_KEYS = 500;

export type { DocumentAnalysis };

interface Definition {
    readonly kind: string;
    readonly name: string;
    readonly key: string;
    readonly startLine: number;
    readonly endLine: number;
}

function toSymbol({ key, ...spec }: Definition): ParsedSymbol {
    return plainSymbol({ ...spec, defs: [key] });
}

interface ContractScope {
    readonly lines: LineCounter;
    readonly context: ModuleContext;
}

interface Entry {
    readonly name: string;
    readonly line: number;
}

/** Leaf keys of a YAML or JSON mapping as dotted names. Values are never returned. */
function leafKeys(map: YAMLMap, prefix: string, lines: LineCounter): Entry[] {
    return map.items.flatMap((pair) => {
        if (!isScalar(pair.key) || !pair.key.range) {
            return [];
        }
        const name = prefix ? `${prefix}.${String(pair.key.value)}` : String(pair.key.value);
        return isMap(pair.value)
            ? leafKeys(pair.value, name, lines)
            : [{ name, line: lines.linePos(pair.key.range[0]).line }];
    });
}

function propertyKeys(content: string): Entry[] {
    return content.split('\n').flatMap((line, index) => {
        const name = /^\s*([^#!=:\s][^=:\s]*)\s*[=:]/.exec(line)?.[1];
        return name ? [{ name, line: index + 1 }] : [];
    });
}

function configAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    let entries: Entry[];
    if (context.relPath.endsWith('.properties')) {
        entries = propertyKeys(content);
    } else {
        const lines = new LineCounter();
        const document = parseDocument(content, { lineCounter: lines });
        entries = isMap(document.contents) ? leafKeys(document.contents, '', lines) : [];
    }
    // Only key names are kept, each on its own line: configuration values are never stored
    const names = content.split('\n').map(() => '');
    const symbols = entries.slice(0, MAX_KEYS).map((entry) => {
        names[entry.line - 1] = entry.name;
        const key = `config:${context.sourceId}/${context.module}:${entry.name}`;
        return toSymbol({ kind: 'config', name: entry.name, key, startLine: entry.line, endLine: entry.line });
    });
    return { symbols, content: names.join('\n') };
}

function operationSymbol(path: string, operation: Pair, scope: ContractScope): ParsedSymbol[] {
    const { lines, context } = scope;
    if (!isScalar(operation.key) || !isMap(operation.value)) {
        return [];
    }
    const method = String(operation.key.value).toUpperCase();
    if (!HTTP_METHODS.includes(method)) {
        return [];
    }
    const startLine = lines.linePos(operation.key.range?.[0] ?? 0).line;
    const endLine = Math.max(startLine, lines.linePos(operation.value.range?.[1] ?? 0).line);
    const name = `${method} ${path}`;
    return [toSymbol({ kind: 'endpoint', name, key: `http:${context.service}:${name}`, startLine, endLine })];
}

/** One definition per operation of an OpenAPI or Swagger contract. */
function contractAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    const scope: ContractScope = { lines: new LineCounter(), context };
    const paths = parseDocument(content, { lineCounter: scope.lines }).get('paths');
    const symbols = (isMap(paths) ? paths.items : []).flatMap((pair) => {
        const path = isScalar(pair.key) ? normalizePath(String(pair.key.value)) : null;
        const operations = path && isMap(pair.value) ? pair.value.items : [];
        return operations.flatMap((operation) => operationSymbol(path ?? '', operation, scope));
    });
    return { symbols, content };
}

/** One definition per channel of an AsyncAPI contract: its `address` (3.x), else its name (2.x). */
function channelAnalysis(content: string): DocumentAnalysis {
    const lines = new LineCounter();
    const channels = parseDocument(content, { lineCounter: lines }).get('channels');
    const symbols = (isMap(channels) ? channels.items : []).flatMap((pair) => {
        if (!isScalar(pair.key) || !pair.key.range || !isMap(pair.value)) {
            return [];
        }
        // `address: null` says the topic is not known, which `get` alone cannot tell from a missing key
        const topic = pair.value.has('address') ? pair.value.get('address') : pair.key.value;
        if (typeof topic !== 'string') {
            return [];
        }
        const startLine = lines.linePos(pair.key.range[0]).line;
        const endLine = Math.max(startLine, lines.linePos(pair.value.range?.[1] ?? 0).line);
        return [toSymbol({ kind: 'topic', name: topic, key: `topic:${topic}`, startLine, endLine })];
    });
    return { symbols, content };
}

/** OpenAPI, Swagger and AsyncAPI files, recognised by their top-level version key. */
function contractFile(content: string, context: ModuleContext): DocumentAnalysis | null {
    if (OPENAPI_HEAD.test(content)) {
        return contractAnalysis(content, context);
    }
    return ASYNCAPI_HEAD.test(content) ? channelAnalysis(content) : null;
}

function sqlAnalysis(content: string, context: ModuleContext): DocumentAnalysis {
    const statement = /\b(?:create|alter)\s+(?:or\s+replace\s+)?(?:table|view)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?(?:["`]?\w+["`]?\.)?["`]?(\w+)[^;]*/gi;
    const symbols = [...content.matchAll(statement)].map((match) => {
        const startLine = content.slice(0, match.index).split('\n').length;
        const endLine = startLine + match[0].split('\n').length - 1;
        const name = match[1].toLowerCase();
        return toSymbol({ kind: 'table', name, key: tableKey(context, name), startLine, endLine });
    });
    return { symbols, content };
}

const BY_LANGUAGE: Readonly<Record<string, (content: string, context: ModuleContext) => DocumentAnalysis>> = {
    sql: sqlAnalysis, docs: linkAnalysis, iac: terraformAnalysis
};

/** Contract, configuration, deployment, schema and document files. Null when the file is none of these. */
export function analyzeDocument(content: string, language: string, context: ModuleContext): DocumentAnalysis | null {
    if (Object.hasOwn(BY_LANGUAGE, language)) {
        return BY_LANGUAGE[language](content, context);
    }
    const name = context.relPath.slice(context.relPath.lastIndexOf('/') + 1);
    if (CONFIG_NAME.test(name)) {
        return configAnalysis(content, context);
    }
    if (/\.ya?ml$/i.test(name) && MANIFEST_HEAD.test(content) && KIND_HEAD.test(content)) {
        return kubernetesAnalysis(content, context);
    }
    return /\.(ya?ml|json)$/i.test(name) ? contractFile(content, context) : null;
}
