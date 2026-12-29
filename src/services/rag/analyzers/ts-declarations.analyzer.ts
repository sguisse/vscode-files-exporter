import type { Node } from 'web-tree-sitter';
import { children } from './ts-imports.analyzer.ts';

export interface Declaration {
    readonly node: Node;
    readonly nameNode: Node;
    readonly kind: string;
    /** `name`, or `Class.method` for members. */
    readonly qualifiedName: string;
}

export interface Declarations {
    readonly list: Declaration[];
    /** Local name to the names it is exported as. */
    readonly exports: Map<string, Set<string>>;
}

const KINDS: Readonly<Record<string, string>> = {
    function_declaration: 'function',
    generator_function_declaration: 'function',
    class_declaration: 'class',
    abstract_class_declaration: 'class',
    interface_declaration: 'interface',
    type_alias_declaration: 'type',
    enum_declaration: 'enum'
};
const FUNCTION_VALUES = new Set(['arrow_function', 'function_expression', 'function', 'class']);

export function collectDeclarations(root: Node): Declarations {
    const declarations: Declarations = { list: [], exports: new Map() };
    for (const statement of children(root)) {
        if (statement.type === 'export_statement') {
            addExport(statement, declarations);
        } else if (statement.type === 'expression_statement') {
            addCommonJs(statement, declarations);
        } else {
            addDeclaration(statement, declarations);
        }
    }
    return declarations;
}

function markExported(declarations: Declarations, local: string, exportedAs: string): void {
    const names = declarations.exports.get(local) ?? new Set<string>();
    declarations.exports.set(local, names.add(exportedAs));
}

function addExport(statement: Node, declarations: Declarations): void {
    if (statement.childForFieldName('source')) {
        return;
    }
    const declaration = statement.childForFieldName('declaration');
    if (declaration) {
        const isDefault = statement.children.some((child) => child?.type === 'default');
        for (const name of addDeclaration(declaration, declarations)) {
            markExported(declarations, name, isDefault ? 'default' : name);
        }
        return;
    }
    const value = statement.childForFieldName('value');
    if (value) {
        addDefaultValue(value, declarations);
        return;
    }
    addExportClause(statement, declarations);
}

function addExportClause(statement: Node, declarations: Declarations): void {
    const clause = children(statement).find((child) => child.type === 'export_clause');
    for (const specifier of clause ? children(clause) : []) {
        const name = specifier.childForFieldName('name')?.text;
        if (name) {
            markExported(declarations, name, specifier.childForFieldName('alias')?.text ?? name);
        }
    }
}

function addDefaultValue(value: Node, declarations: Declarations): void {
    if (value.type === 'identifier') {
        markExported(declarations, value.text, 'default');
        return;
    }
    declarations.list.push({ node: value, nameNode: value, kind: 'function', qualifiedName: 'default' });
    markExported(declarations, 'default', 'default');
}

/** Returns the top-level names declared by the statement. */
function addDeclaration(node: Node, declarations: Declarations): string[] {
    if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
        return children(node).flatMap((declarator) => addVariable(declarator, declarations));
    }
    const kind = KINDS[node.type];
    const nameNode = node.childForFieldName('name');
    if (!kind || !nameNode) {
        return [];
    }
    declarations.list.push({ node, nameNode, kind, qualifiedName: nameNode.text });
    if (kind === 'class') {
        addMethods(node, nameNode.text, declarations);
    }
    return [nameNode.text];
}

function addVariable(declarator: Node, declarations: Declarations): string[] {
    const nameNode = declarator.childForFieldName('name');
    const value = declarator.childForFieldName('value');
    const isRequire = value?.childForFieldName('function')?.text === 'require';
    if (nameNode?.type !== 'identifier' || isRequire) {
        return [];
    }
    const kind = value && FUNCTION_VALUES.has(value.type) ? 'function' : 'variable';
    declarations.list.push({ node: declarator, nameNode, kind, qualifiedName: nameNode.text });
    return [nameNode.text];
}

function addMethods(classNode: Node, className: string, declarations: Declarations): void {
    const body = classNode.childForFieldName('body');
    for (const member of body ? children(body) : []) {
        const nameNode = member.childForFieldName('name');
        if (member.type === 'method_definition' && nameNode) {
            const qualifiedName = `${className}.${nameNode.text}`;
            declarations.list.push({ node: member, nameNode, kind: 'method', qualifiedName });
        }
    }
}

/** `module.exports = …`, `module.exports.name = …` and `exports.name = …`. */
function addCommonJs(statement: Node, declarations: Declarations): void {
    const assignment = children(statement)[0];
    const left = assignment?.childForFieldName('left');
    const right = assignment?.childForFieldName('right');
    if (!left || !right) {
        return;
    }
    const member = /^(?:module\.)?exports\.([\w$]+)$/.exec(left.text)?.[1];
    if (left.text === 'module.exports') {
        addModuleExports(right, declarations);
    } else if (member) {
        addNamedExport({ member, left, right }, declarations);
    }
}

function addNamedExport(
    args: { readonly member: string; readonly left: Node; readonly right: Node },
    declarations: Declarations
): void {
    const { member, left, right } = args;
    const property = left.childForFieldName('property');
    if (property && FUNCTION_VALUES.has(right.type)) {
        declarations.list.push({ node: right, nameNode: property, kind: 'function', qualifiedName: member });
        markExported(declarations, member, member);
    } else if (right.type === 'identifier') {
        markExported(declarations, right.text, member);
    }
}

function addModuleExports(value: Node, declarations: Declarations): void {
    if (value.type === 'identifier') {
        markExported(declarations, value.text, 'default');
        return;
    }
    for (const property of value.type === 'object' ? children(value) : []) {
        const exportedAs = property.childForFieldName('key')?.text ?? property.text;
        const local = property.childForFieldName('value')?.text ?? exportedAs;
        markExported(declarations, local, exportedAs);
    }
}
