import type { Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { configFacts, type Fact } from './facts.util.ts';
import { collectJavaDeclarations, parameters, type JavaOwner } from './java-declarations.analyzer.ts';
import { collectJavaNames, resolveTypeName, type JavaNames } from './java-names.analyzer.ts';
import type { ModuleContext } from './module-key.util.ts';
import { springFacts } from './spring.analyzer.ts';
import { children, deduplicate, factLinks, fieldText, fileSymbol, link, visitOwned } from './symbol.util.ts';

interface Scope {
    readonly context: ModuleContext;
    readonly names: JavaNames;
    /** Method symbol to the types of its parameters and local variables. */
    readonly locals: Map<ParsedSymbol, Map<string, string>>;
}

export function extractJava(root: Node, context: ModuleContext): ParsedSymbol[] {
    const names = collectJavaNames(root);
    const imported = [...names.types.values()];
    const { symbols, owners } = collectJavaDeclarations(root, names);
    const file = fileSymbol(root, context.relPath);
    file.links.push(...imported.map((fqn) => link(`java:${fqn}`, 'IMPORTS', 1)));
    const scope: Scope = { context, names, locals: new Map() };
    const owned = { file: { symbol: file, type: null }, owners };
    visitOwned<JavaOwner>(root, owned, (node, owner) => addLocal(node, owner, scope));
    visitOwned<JavaOwner>(root, owned, (node, owner) => addReferences(node, owner, scope));
    return [file, ...symbols].map(deduplicate);
}

/** `[name, written type]` pairs declared by a node. */
function declaredVariables(node: Node): Array<[string, string]> {
    if (node.type === 'method_declaration' || node.type === 'constructor_declaration') {
        return parameters(node).map((arg): [string, string] => [arg.name, arg.type]);
    }
    if (node.type === 'local_variable_declaration') {
        return [localVariable(node)];
    }
    return node.type === 'enhanced_for_statement' ? [[fieldText(node, 'name'), fieldText(node, 'type')]] : [];
}

/** `var` takes the type of the object it is initialised with. */
function localVariable(node: Node): [string, string] {
    const declarator = node.childForFieldName('declarator');
    const written = fieldText(node, 'type');
    const type = written === 'var' ? fieldText(declarator?.childForFieldName('value'), 'type') : written;
    return [fieldText(declarator, 'name'), type];
}

// ponytail: one flat scope per method, ignoring block scopes
function addLocal(node: Node, owner: JavaOwner, scope: Scope): void {
    for (const [name, written] of declaredVariables(node)) {
        const fqn = resolveTypeName(written, scope.names);
        if (fqn) {
            const locals = scope.locals.get(owner.symbol) ?? new Map<string, string>();
            scope.locals.set(owner.symbol, locals.set(name, fqn));
        }
    }
}

/** True when the identifier names a method or invocation rather than reading a variable. */
function isMethodName(node: Node): boolean {
    const parent = node.parent;
    if (parent?.type === 'method_declaration') {
        return true;
    }
    return parent?.type === 'method_invocation' && parent.childForFieldName('name')?.id === node.id;
}

/** A method that reads a `@Value` field depends on its configuration keys. */
function fieldReadFacts(node: Node, owner: JavaOwner, scope: Scope): Fact[] {
    const keys = node.type === 'identifier' ? owner.type?.valueFields.get(node.text) : undefined;
    if (!keys || isMethodName(node) || scope.locals.get(owner.symbol)?.has(node.text)) {
        return [];
    }
    return keys.flatMap((key) => configFacts(scope.context, key));
}

function addReferences(node: Node, owner: JavaOwner, scope: Scope): void {
    const line = node.startPosition.row + 1;
    const facts = [...springFacts(node, scope.context), ...fieldReadFacts(node, owner, scope)];
    owner.symbol.links.push(...factLinks(facts, line));
    const add = (key: string, kind: string): void => {
        owner.symbol.links.push(link(key, kind, line));
    };
    if (node.type === 'object_creation_expression') {
        const fqn = resolveTypeName(node.childForFieldName('type')?.text ?? '', scope.names);
        if (fqn) {
            add(`java:${fqn}`, 'USES_TYPE');
            add(`java:${fqn}#<init>/${argumentCount(node)}`, 'CALLS');
        }
    } else if (node.type === 'method_invocation') {
        const name = node.childForFieldName('name')?.text ?? '';
        const target = receiverType(node, owner, scope);
        if (target) {
            add(`java:${target}#${name}/${argumentCount(node)}`, 'CALLS');
        }
    }
}

function argumentCount(node: Node): number {
    const list = node.childForFieldName('arguments');
    return list ? children(list).filter((child) => !child.type.endsWith('comment')).length : 0;
}

/** Fully qualified type the method is invoked on. Chained calls stay unresolved. */
function receiverType(node: Node, owner: JavaOwner, scope: Scope): string | null {
    const object = node.childForFieldName('object');
    if (!object) {
        return scope.names.statics.get(fieldText(node, 'name')) ?? owner.type?.fqn ?? null;
    }
    const keywords: Readonly<Record<string, () => string | null>> = {
        this: () => owner.type?.fqn ?? null,
        super: () => owner.type?.superclass ?? null,
        object_creation_expression: () => resolveTypeName(fieldText(object, 'type'), scope.names)
    };
    return Object.hasOwn(keywords, object.type) ? keywords[object.type]() : variableType(object, owner, scope);
}

function variableType(object: Node, owner: JavaOwner, scope: Scope): string | null {
    const field = object.type === 'field_access' && object.childForFieldName('object')?.type === 'this';
    const name = field ? fieldText(object, 'field') : object.text;
    const known = scope.locals.get(owner.symbol)?.get(name) ?? owner.type?.fields.get(name);
    // A capitalized receiver that is not a variable is a static call
    return known ?? (/^[A-Z]\w*$/.test(name) ? resolveTypeName(name, scope.names) : null);
}
