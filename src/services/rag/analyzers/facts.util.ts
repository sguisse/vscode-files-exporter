import type { ModuleContext } from './module-key.util.ts';

/** A framework relationship found in source, on top of plain calls and imports. */
export interface Fact {
    readonly key: string;
    readonly kind: string;
    readonly confidence: number;
}

export const HTTP_METHODS: readonly string[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
// A SQL statement writes its first keyword in one case, which sentences such as "Update x" do not
const SQL_START = /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|select|insert|update|delete|with)\b/;
const SQL_SHAPE = /^\s*(select\b[\s\S]*?\bfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|with\s+\w+\s+as\s*\()/i;
const SQL_TABLE = /\b(from|join|insert\s+into|update|delete\s+from)\s+(?:\$\{[^}]*\}\.|["`]?\w+["`]?\.)?["`]?([a-z_]\w*)(\s*\()?/gi;
const NOT_A_TABLE = /^(set|select|lateral|unnest|only|pg_\w+)$/i;

/** `/a/:id`, `/a/{id}`, `/a/<int:id>` and `/a/${id}` all become `/a/{}`. Null when it is not a path. */
export function normalizePath(raw: string): string | null {
    const path = raw.replace(/^\$\{[^}]*\}(?=\/)/, '').replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0];
    if (!path.startsWith('/')) {
        return null;
    }
    const segments = path.split('/').map((segment) =>
        /^(:.*|\{.*\}|<.*>|\[.*\])$|\$\{|\{\}/.test(segment) ? '{}' : segment);
    return segments.join('/').replace(/(?<!^)(?<!\/)\/+$/, '');
}

/** A handler exposes its route under its service name and the wildcard, and defines neither. */
export function serverFacts(context: ModuleContext, method: string, rawPath: string): Fact[] {
    const path = normalizePath(rawPath.startsWith('/') ? rawPath : `/${rawPath}`);
    const methods = method === 'ANY' ? HTTP_METHODS : [method];
    return path === null ? [] : methods.flatMap((name) => [context.service, '*'].map(
        (service) => ({ key: `http:${service}:${name} ${path}`, kind: 'EXPOSES', confidence: 2 })));
}

export function clientFacts(service: string, method: string, rawPath: string): Fact[] {
    const path = normalizePath(rawPath);
    const confidence = service === '*' ? 1 : 2;
    return path === null ? [] : [{ key: `http:${service}:${method} ${path}`, kind: 'CALLS_REMOTE', confidence }];
}

export function topicFact(topic: string, kind: 'PRODUCES_EVENT' | 'CONSUMES_EVENT'): Fact {
    return { key: `topic:${topic}`, kind, confidence: 2 };
}

/** Code in a module reads its own key and the root one, so a root change reaches every module. */
export function configFacts(context: ModuleContext, name: string): Fact[] {
    return [...new Set([context.module, ''])].map(
        (module) => ({ key: `config:${context.sourceId}/${module}:${name}`, kind: 'READS_CONFIG', confidence: 1 }));
}

export function tableKey(context: ModuleContext, table: string): string {
    return `table:${context.sourceId}:${table.toLowerCase()}`;
}

/** Tables read or written by a string literal that is a SQL statement. */
export function sqlFacts(context: ModuleContext, text: string): Fact[] {
    if (!SQL_START.test(text) || !SQL_SHAPE.test(text)) {
        return [];
    }
    const derived = new Set([...text.matchAll(/\b(\w+)\s+as\s*\(/gi)].map((match) => match[1].toLowerCase()));
    return [...text.matchAll(SQL_TABLE)].flatMap(([, verb, table, call]) => {
        const reads = /^(from|join)$/i.test(verb);
        // `from generate_series(…)` is a function call; `insert into t(…)` is not
        if (NOT_A_TABLE.test(table) || derived.has(table.toLowerCase()) || (reads && call)) {
            return [];
        }
        return [{ key: tableKey(context, table), kind: reads ? 'READS_TABLE' : 'WRITES_TABLE', confidence: 2 }];
    });
}

export function serviceName(directory: string): string {
    return directory.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function isTestPath(relPath: string): boolean {
    return /(^|\/)(tests?|__tests__)\/|[._](spec|test)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.py$|Tests?\.java$/
        .test(relPath);
}
