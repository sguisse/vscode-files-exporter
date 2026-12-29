import type { Node } from 'web-tree-sitter';
import { importedModuleKey, type ModuleContext } from './module-key.util.ts';

/** A local name bound to another module. `name` is null for a namespace or whole-module object. */
export interface Binding {
    readonly module: string;
    readonly name: string | null;
    readonly line: number;
}

export interface ReExport {
    readonly module: string;
    readonly name: string;
    readonly exportedAs: string;
    readonly line: number;
}

export interface Imports {
    readonly bindings: Map<string, Binding>;
    readonly reExports: ReExport[];
}

interface ModuleRef {
    readonly context: ModuleContext;
    readonly imports: Imports;
}

export function children(node: Node): Node[] {
    return node.namedChildren.filter((child): child is Node => child !== null);
}

function stringValue(node: Node | null | undefined): string | null {
    return node?.type === 'string' ? node.text.slice(1, -1) : null;
}

function requiredSpecifier(value: Node | null): string | null {
    if (value?.type !== 'call_expression' || value.childForFieldName('function')?.text !== 'require') {
        return null;
    }
    const args = value.childForFieldName('arguments');
    return args ? stringValue(children(args)[0]) : null;
}

export function collectImports(root: Node, context: ModuleContext): Imports {
    const imports: Imports = { bindings: new Map(), reExports: [] };
    const ref: ModuleRef = { context, imports };
    for (const statement of children(root)) {
        const source = stringValue(statement.childForFieldName('source'));
        const module = source === null ? null : importedModuleKey(context, source);
        if (module && statement.type === 'import_statement') {
            addImportClause(statement, module, imports);
        } else if (module && statement.type === 'export_statement') {
            addReExports(statement, module, imports);
        } else if (statement.type === 'lexical_declaration' || statement.type === 'variable_declaration') {
            addRequires(statement, ref);
        }
    }
    return imports;
}

function addImportClause(statement: Node, module: string, imports: Imports): void {
    const line = statement.startPosition.row + 1;
    const clause = children(statement).find((child) => child.type === 'import_clause');
    for (const part of clause ? children(clause) : []) {
        if (part.type === 'identifier') {
            imports.bindings.set(part.text, { module, name: 'default', line });
        } else if (part.type === 'namespace_import') {
            imports.bindings.set(children(part)[0]?.text ?? '', { module, name: null, line });
        } else {
            addNamedImports(part, module, imports);
        }
    }
}

function addNamedImports(named: Node, module: string, imports: Imports): void {
    const line = named.startPosition.row + 1;
    for (const specifier of children(named)) {
        const name = specifier.childForFieldName('name')?.text;
        if (name) {
            imports.bindings.set(specifier.childForFieldName('alias')?.text ?? name, { module, name, line });
        }
    }
}

// ponytail: `export * from` is skipped; package keys already cover published barrels
function addReExports(statement: Node, module: string, imports: Imports): void {
    const clause = children(statement).find((child) => child.type === 'export_clause');
    for (const specifier of clause ? children(clause) : []) {
        const name = specifier.childForFieldName('name')?.text;
        if (name) {
            const exportedAs = specifier.childForFieldName('alias')?.text ?? name;
            imports.reExports.push({ module, name, exportedAs, line: statement.startPosition.row + 1 });
        }
    }
}

function addRequires(statement: Node, ref: ModuleRef): void {
    for (const declarator of children(statement)) {
        const specifier = requiredSpecifier(declarator.childForFieldName('value'));
        const module = specifier === null ? null : importedModuleKey(ref.context, specifier);
        const target = declarator.childForFieldName('name');
        if (module && target) {
            addRequireBinding(target, module, ref.imports);
        }
    }
}

function addRequireBinding(target: Node, module: string, imports: Imports): void {
    const line = target.startPosition.row + 1;
    if (target.type === 'identifier') {
        imports.bindings.set(target.text, { module, name: null, line });
        return;
    }
    for (const property of children(target)) {
        const name = property.childForFieldName('key')?.text ?? property.text;
        imports.bindings.set(property.childForFieldName('value')?.text ?? name, { module, name, line });
    }
}
