import type { Node } from 'web-tree-sitter';
import type { ModuleContext, PythonModule } from './module-key.util.ts';
import { children, visitOwned } from './symbol.util.ts';

/** A local name bound to another module. `name` is null for `import x`. */
export interface PythonBinding {
    readonly module: string;
    readonly name: string | null;
    readonly relative: boolean;
    readonly line: number;
}

function info(context: ModuleContext): PythonModule {
    if (!context.python) {
        throw new Error(`Missing Python module information for ${context.relPath}`);
    }
    return context.python;
}

/** Key prefix of a module: scoped to this source when the module lives in it, global otherwise. */
export function pythonModuleKey(context: ModuleContext, module: string, relative: boolean): string {
    const local = relative || info(context).localRoots.has(module.split('.')[0]);
    return local ? `py:${context.sourceId}/${module}` : `py:${module}`;
}

/** Keys under which other files can reach `name`. */
export function pythonDefinitionKeys(context: ModuleContext, name: string): string[] {
    const { module, packaged } = info(context);
    const scoped = `py:${context.sourceId}/${module}#${name}`;
    return packaged ? [scoped, `py:${module}#${name}`] : [scoped];
}

/** `..x` seen from module `a.b.c` is `a.x`. */
function absoluteModule(written: Node, context: ModuleContext): { module: string; relative: boolean } {
    if (written.type !== 'relative_import') {
        return { module: written.text, relative: false };
    }
    const level = /^\.+/.exec(written.text)?.[0].length ?? 1;
    const parts = info(context).module.split('.');
    const isPackage = context.relPath.endsWith('__init__.py');
    const base = parts.slice(0, parts.length - level + (isPackage ? 1 : 0));
    const rest = written.text.slice(level);
    return { module: [...base, ...rest ? [rest] : []].join('.'), relative: true };
}

export function collectPythonImports(root: Node, context: ModuleContext): Map<string, PythonBinding> {
    const bindings = new Map<string, PythonBinding>();
    // Imports can appear inside functions, so the whole tree is visited
    visitOwned<null>(root, { file: null, owners: new Map() }, (node) => {
        if (node.type === 'import_statement') {
            addImport(node, bindings);
        } else if (node.type === 'import_from_statement') {
            addFromImport(node, context, bindings);
        }
    });
    return bindings;
}

function aliased(node: Node): { name: string; alias: string } {
    const name = node.childForFieldName('name')?.text ?? node.text;
    return { name, alias: node.childForFieldName('alias')?.text ?? name };
}

function addImport(node: Node, bindings: Map<string, PythonBinding>): void {
    const line = node.startPosition.row + 1;
    for (const item of children(node)) {
        const { name, alias } = aliased(item);
        bindings.set(alias, { module: name, name: null, relative: false, line });
    }
}

// ponytail: `from x import *` is not resolved
function addFromImport(node: Node, context: ModuleContext, bindings: Map<string, PythonBinding>): void {
    const line = node.startPosition.row + 1;
    const source = node.childForFieldName('module_name');
    if (!source) {
        return;
    }
    const target = absoluteModule(source, context);
    for (const item of node.childrenForFieldName('name')) {
        if (item) {
            const { name, alias } = aliased(item);
            bindings.set(alias, { ...target, name, line });
        }
    }
}
