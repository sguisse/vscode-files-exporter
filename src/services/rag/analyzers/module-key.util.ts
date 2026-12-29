import { posix } from 'node:path';

export interface PythonModule {
    /** Dotted module name, e.g. `acme.price`. */
    readonly module: string;
    /** True inside a directory with `__init__.py`, so other sources can import it. */
    readonly packaged: boolean;
    /** Top-level names importable from this source. */
    readonly localRoots: ReadonlySet<string>;
}

export interface ModuleContext {
    readonly sourceId: string;
    readonly relPath: string;
    readonly packageName: string;
    /** Monorepo module directory, or '' for the source root. */
    readonly module: string;
    /** Name other services use to call this code. */
    readonly service: string;
    readonly python?: PythonModule;
}

export function stripExtension(path: string): string {
    return path.replace(/(\.d)?\.(tsx|ts|mts|cts|jsx|js|mjs|cjs)$/, '');
}

export function ownModuleKey(context: ModuleContext): string {
    return `ts:${context.sourceId}/${stripExtension(context.relPath)}`;
}

/** Key prefix for an import specifier, or null when a relative import leaves the source. */
export function importedModuleKey(context: ModuleContext, specifier: string): string | null {
    if (specifier.startsWith('.')) {
        const target = posix.join(posix.dirname(context.relPath), specifier).replace(/\/$/, '');
        if (target === '..' || target.startsWith('../')) {
            return null;
        }
        return `ts:${context.sourceId}/${target === '.' ? '' : stripExtension(target)}`;
    }
    // ponytail: a package subpath import maps to the package root key; resolve `exports` maps if this misses
    const parts = specifier.split('/');
    return `ts:${specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]}`;
}

/** Keys under which other files can reach `name`. `exported` adds the published package key. */
export function definitionKeys(context: ModuleContext, name: string, exported: boolean): string[] {
    const modulePath = stripExtension(context.relPath);
    const keys = [`ts:${context.sourceId}/${modulePath}#${name}`];
    if (posix.basename(modulePath) === 'index') {
        const directory = posix.dirname(modulePath);
        keys.push(`ts:${context.sourceId}/${directory === '.' ? '' : directory}#${name}`);
    }
    if (exported && context.packageName) {
        keys.push(`ts:${context.packageName}#${name}`);
    }
    return keys;
}
