import type { Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { definitionKeys, ownModuleKey, type ModuleContext } from './module-key.util.ts';
import { routeSymbols, type RouteSymbol } from './route.util.ts';
import {
    children, declaredSymbol, deduplicate, factLinks, fieldText, fileSymbol, link, visitOwned
} from './symbol.util.ts';
import { collectDeclarations, type Declaration, type Declarations } from './ts-declarations.analyzer.ts';
import { collectImports, type Imports } from './ts-imports.analyzer.ts';
import { declaredRouteFacts, expressRoute, webFacts } from './web-ts.analyzer.ts';

interface FileFacts {
    readonly context: ModuleContext;
    readonly imports: Imports;
    readonly localNames: Set<string>;
    /** Variable, parameter or field name to the key of its class. */
    readonly instances: Map<string, string>;
}

interface Owned {
    readonly symbol: ParsedSymbol;
    readonly className: string | null;
}

export function extractTs(root: Node, context: ModuleContext): ParsedSymbol[] {
    const imports = collectImports(root, context);
    const declarations = collectDeclarations(root);
    const localNames = new Set(declarations.list.map((item) => item.qualifiedName));
    const facts: FileFacts = { context, imports, localNames, instances: new Map() };
    const file = withImports(fileSymbol(root, context.relPath), facts);
    const owners = new Map<number, Owned>();
    const symbols = declarations.list.map((declaration) => {
        const symbol = declarationSymbol(declaration, declarations, context);
        const className = declaration.kind === 'method' ? declaration.qualifiedName.split('.')[0] : null;
        owners.set(declaration.node.id, { symbol, className });
        return symbol;
    });
    const routes = routeSymbols(root, context, expressRoute);
    for (const route of routes) {
        owners.set(route.node.id, { symbol: route.symbol, className: null });
    }
    const scope = { file: { symbol: file, className: null }, owners };
    visitOwned<Owned>(root, scope, (node) => addInstance(node, facts));
    visitOwned<Owned>(root, scope, (node, owned) => addReferences(node, owned, facts));
    routes.forEach((route) => addHandlers(route, facts));
    return [file, ...symbols, ...routes.map((route) => route.symbol)].map(deduplicate);
}

/** The route calls the handlers passed to its registration by reference. */
function addHandlers(route: RouteSymbol, facts: FileFacts): void {
    for (const handler of route.handlers) {
        const key = targetKey(handler, null, facts);
        if (key) {
            route.symbol.links.push(link(key, 'CALLS', route.symbol.startLine));
        }
    }
}

function targetKey(target: Node, className: string | null, facts: FileFacts): string | null {
    return target.type === 'member_expression' ? resolveMember(target, className, facts) : nameKey(target.text, facts);
}

function withImports(file: ParsedSymbol, facts: FileFacts): ParsedSymbol {
    for (const binding of facts.imports.bindings.values()) {
        if (binding.name !== null) {
            file.links.push(link(`${binding.module}#${binding.name}`, 'IMPORTS', binding.line));
        }
    }
    for (const item of facts.imports.reExports) {
        file.links.push(link(`${item.module}#${item.name}`, 'IMPORTS', item.line));
        file.defs.push(...definitionKeys(facts.context, item.exportedAs, true));
    }
    return file;
}

function declarationSymbol(declaration: Declaration, declarations: Declarations, context: ModuleContext): ParsedSymbol {
    const { qualifiedName } = declaration;
    const [owner, member] = qualifiedName.split('.');
    const defs = definitionKeys(context, qualifiedName, false);
    for (const exported of declarations.exports.get(owner) ?? []) {
        defs.push(...definitionKeys(context, member ? `${exported}.${member}` : exported, true));
    }
    const symbol = declaredSymbol({ ...declaration, name: member ?? qualifiedName, defs });
    const routed = declaredRouteFacts(declaration.node, qualifiedName, context);
    symbol.links.push(...factLinks(routed, symbol.startLine));
    return symbol;
}

/** Key of the class or value a plain name refers to. */
function nameKey(name: string, facts: FileFacts): string | null {
    const binding = facts.imports.bindings.get(name);
    if (binding) {
        return `${binding.module}#${binding.name ?? 'default'}`;
    }
    return facts.localNames.has(name) ? `${ownModuleKey(facts.context)}#${name}` : null;
}

// ponytail: one flat scope per file, so two same-named variables of different classes collide
function addInstance(node: Node, facts: FileFacts): void {
    const name = node.childForFieldName('name') ?? node.childForFieldName('pattern');
    if (!name) {
        return;
    }
    const value = node.childForFieldName('value');
    const annotation = node.childForFieldName('type');
    const type = value?.type === 'new_expression'
        ? value.childForFieldName('constructor')
        : annotation && children(annotation)[0];
    const key = type ? nameKey(type.text, facts) : null;
    if (key) {
        facts.instances.set(name.text, key);
    }
}

function addReferences(node: Node, owned: Owned, facts: FileFacts): void {
    const line = node.startPosition.row + 1;
    owned.symbol.links.push(...factLinks(webFacts(node, facts.context), line));
    for (const [target, kind] of references(node)) {
        const key = targetKey(target, owned.className, facts);
        if (key) {
            owned.symbol.links.push(link(key, kind, line));
        }
    }
}

function references(node: Node): Array<[Node, string]> {
    if (node.type === 'call_expression' || node.type === 'new_expression') {
        const callee = node.childForFieldName(node.type === 'call_expression' ? 'function' : 'constructor');
        return callee ? [[callee, 'CALLS']] : [];
    }
    if (node.type === 'jsx_opening_element' || node.type === 'jsx_self_closing_element') {
        const tag = node.childForFieldName('name');
        return tag && /^[A-Z]/.test(tag.text) ? [[tag, 'CALLS']] : [];
    }
    return node.type === 'class_heritage' ? heritage(node) : [];
}

/** TypeScript wraps heritage in clauses; JavaScript puts the expression directly inside. */
function heritage(node: Node): Array<[Node, string]> {
    return children(node).flatMap((clause): Array<[Node, string]> => {
        if (clause.type === 'implements_clause') {
            return children(clause).map((type): [Node, string] => [type, 'IMPLEMENTS']);
        }
        const value = clause.type === 'extends_clause' ? clause.childForFieldName('value') : clause;
        return value ? [[value, 'INHERITS']] : [];
    });
}

/** Everything before the property name in the key of `receiver.property`. */
function memberPrefix(receiver: Node, className: string | null, facts: FileFacts): string | null {
    const object = receiver.text;
    if (receiver.type === 'new_expression') {
        const created = nameKey(fieldText(receiver, 'constructor'), facts);
        return created && `${created}.`;
    }
    if (object === 'this' && className) {
        return `${ownModuleKey(facts.context)}#${className}.`;
    }
    const binding = facts.imports.bindings.get(object);
    if (binding) {
        return binding.name === null ? `${binding.module}#` : `${binding.module}#${binding.name}.`;
    }
    if (facts.localNames.has(object) && !facts.instances.has(object)) {
        return `${ownModuleKey(facts.context)}#${object}.`;
    }
    const instance = facts.instances.get(object.replace(/^this\./, ''));
    return instance ? `${instance}.` : null;
}

function resolveMember(target: Node, className: string | null, facts: FileFacts): string | null {
    const receiver = target.childForFieldName('object');
    const prefix = receiver && memberPrefix(receiver, className, facts);
    return prefix ? `${prefix}${fieldText(target, 'property')}` : null;
}
