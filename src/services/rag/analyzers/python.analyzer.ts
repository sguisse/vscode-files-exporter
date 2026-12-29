import type { Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import type { ModuleContext } from './module-key.util.ts';
import {
    collectPythonImports, pythonDefinitionKeys, pythonModuleKey, type PythonBinding
} from './python-imports.analyzer.ts';
import { routeSymbols, type RouteSymbol } from './route.util.ts';
import {
    children, declaredSymbol, deduplicate, factLinks, fieldText, fileSymbol, link, visitOwned
} from './symbol.util.ts';
import { decoratorFacts, djangoRoute, pythonFacts } from './web-python.analyzer.ts';

interface Facts {
    readonly context: ModuleContext;
    readonly bindings: Map<string, PythonBinding>;
    readonly localNames: Set<string>;
    /** Variable, parameter or `self.x` to the key of its class. */
    readonly instances: Map<string, string>;
}

interface Owned {
    readonly symbol: ParsedSymbol;
    readonly className: string | null;
}

interface Collected {
    readonly symbols: ParsedSymbol[];
    readonly owners: Map<number, Owned>;
}

export function extractPython(root: Node, context: ModuleContext): ParsedSymbol[] {
    const bindings = collectPythonImports(root, context);
    const collected: Collected = { symbols: [], owners: new Map() };
    for (const statement of children(root)) {
        addDeclaration(statement, context, collected);
    }
    const localNames = new Set(collected.symbols.map((symbol) => symbol.qualifiedName));
    const facts: Facts = { context, bindings, localNames, instances: new Map() };
    const file = withImports(fileSymbol(root, context.relPath), facts);
    const routes = routeSymbols(root, context, (node) => {
        const route = djangoRoute(node, context);
        return route && { method: 'ANY', path: route.path, handlers: [route.handler] };
    });
    for (const route of routes) {
        collected.owners.set(route.node.id, { symbol: route.symbol, className: null });
    }
    const scope = { file: { symbol: file, className: null }, owners: collected.owners };
    visitOwned<Owned>(root, scope, (node) => addInstance(node, facts));
    visitOwned<Owned>(root, scope, (node, owned) => addReferences(node, owned, facts));
    visitOwned<Owned>(root, scope, (node) => addDecoratorFacts(node, context, collected.owners));
    routes.forEach((route) => addHandlers(route, facts));
    return [file, ...collected.symbols, ...routes.map((route) => route.symbol)].map(deduplicate);
}

/** Route decorators belong to the function they decorate. */
function addDecoratorFacts(node: Node, context: ModuleContext, owners: ReadonlyMap<number, Owned>): void {
    const definition = node.type === 'decorated_definition' ? node.childForFieldName('definition') : null;
    const owned = definition && owners.get(definition.id);
    for (const decorator of owned ? children(node).filter((child) => child.type === 'decorator') : []) {
        owned?.symbol.links.push(...factLinks(decoratorFacts(decorator, context), owned.symbol.startLine));
    }
}

function addHandlers(route: RouteSymbol, facts: Facts): void {
    for (const handler of route.handlers) {
        const key = targetKey(handler, null, facts);
        if (key) {
            route.symbol.links.push(link(key, 'CALLS', route.symbol.startLine));
        }
    }
}

function addDeclaration(statement: Node, context: ModuleContext, collected: Collected): void {
    const node = statement.childForFieldName('definition') ?? statement;
    if (node.type === 'expression_statement') {
        addVariable(node, context, collected);
        return;
    }
    const nameNode = node.childForFieldName('name');
    if (node.type === 'function_definition' && nameNode) {
        add({ node, nameNode, kind: 'function', owner: null }, context, collected);
    } else if (node.type === 'class_definition' && nameNode) {
        add({ node, nameNode, kind: 'class', owner: null }, context, collected);
        addMethods(node, context, collected);
    }
}

/** A module-level assignment. */
function addVariable(statement: Node, context: ModuleContext, collected: Collected): void {
    const node = children(statement)[0];
    const nameNode = node.childForFieldName('left');
    if (node.type === 'assignment' && nameNode?.type === 'identifier') {
        add({ node, nameNode, kind: 'variable', owner: null }, context, collected);
    }
}

function addMethods(classNode: Node, context: ModuleContext, collected: Collected): void {
    const owner = classNode.childForFieldName('name')?.text ?? '';
    const block = classNode.childForFieldName('body');
    for (const member of block ? children(block) : []) {
        const node = member.childForFieldName('definition') ?? member;
        const nameNode = node.childForFieldName('name');
        if (node.type === 'function_definition' && nameNode) {
            add({ node, nameNode, kind: 'method', owner }, context, collected);
        }
    }
}

function add(
    spec: { node: Node; nameNode: Node; kind: string; owner: string | null },
    context: ModuleContext,
    collected: Collected
): void {
    const name = spec.nameNode.text;
    const qualifiedName = spec.owner ? `${spec.owner}.${name}` : name;
    const defs = pythonDefinitionKeys(context, qualifiedName);
    const symbol = declaredSymbol({ ...spec, name, qualifiedName, defs });
    collected.symbols.push(symbol);
    collected.owners.set(spec.node.id, { symbol, className: spec.owner });
}

function withImports(file: ParsedSymbol, facts: Facts): ParsedSymbol {
    const reExports = facts.context.relPath.endsWith('__init__.py');
    for (const [alias, binding] of facts.bindings) {
        if (binding.name === null) {
            continue;
        }
        const module = pythonModuleKey(facts.context, binding.module, binding.relative);
        file.links.push(link(`${module}#${binding.name}`, 'IMPORTS', binding.line));
        if (reExports) {
            file.defs.push(...pythonDefinitionKeys(facts.context, alias));
        }
    }
    return file;
}

/** Key of the function, class or value a plain name refers to. */
function nameKey(name: string, facts: Facts): string | null {
    const binding = facts.bindings.get(name);
    if (binding?.name) {
        return `${pythonModuleKey(facts.context, binding.module, binding.relative)}#${binding.name}`;
    }
    return facts.localNames.has(name) ? `py:${facts.context.sourceId}/${facts.context.python?.module}#${name}` : null;
}

/** Class key of `Cls()`, recognised by the capitalized name. */
function constructedKey(call: Node, facts: Facts): string | null {
    const called = call.childForFieldName('function')?.text ?? '';
    return /^[A-Z]\w*$/.test(called) ? nameKey(called, facts) : null;
}

// ponytail: one flat scope per file; `x = Cls()` and annotations are the only type evidence
function addInstance(node: Node, facts: Facts): void {
    let target: Node | null | undefined = null;
    let key: string | null = null;
    if (node.type === 'assignment') {
        const value = node.childForFieldName('right');
        const annotation = node.childForFieldName('type');
        target = node.childForFieldName('left');
        if (annotation) {
            key = nameKey(annotation.text, facts);
        } else if (value?.type === 'call') {
            key = constructedKey(value, facts);
        }
    } else if (node.type === 'typed_parameter') {
        target = children(node)[0];
        key = nameKey(node.childForFieldName('type')?.text ?? '', facts);
    }
    if (target && key) {
        facts.instances.set(target.text, key);
    }
}

function addReferences(node: Node, owned: Owned, facts: Facts): void {
    const line = node.startPosition.row + 1;
    owned.symbol.links.push(...factLinks(pythonFacts(node, facts.context), line));
    for (const [key, kind] of references(node, owned.className, facts)) {
        if (key) {
            owned.symbol.links.push(link(key, kind, line));
        }
    }
}

function references(node: Node, className: string | null, facts: Facts): Array<[string | null, string]> {
    if (node.type === 'call') {
        const target = node.childForFieldName('function');
        return target ? [[targetKey(target, className, facts), 'CALLS']] : [];
    }
    if (node.type !== 'class_definition') {
        return [];
    }
    const bases = node.childForFieldName('superclasses');
    return (bases ? children(bases) : []).map((base): [string | null, string] => [targetKey(base, null, facts), 'INHERITS']);
}

function targetKey(target: Node, className: string | null, facts: Facts): string | null {
    if (target.type !== 'attribute') {
        return nameKey(target.text, facts);
    }
    // Celery: `task.delay()` runs `task`
    const task = /^(delay|apply_async)$/.test(fieldText(target, 'attribute')) ? target.childForFieldName('object') : null;
    return task ? targetKey(task, className, facts) : resolveAttribute(target, className, facts);
}

function resolveAttribute(target: Node, className: string | null, facts: Facts): string | null {
    const receiver = target.childForFieldName('object');
    if (!receiver) {
        return null;
    }
    const object = receiver.text;
    const attribute = fieldText(target, 'attribute');
    if (className && (object === 'self' || object === 'cls')) {
        return `${nameKey(className, facts)}.${attribute}`;
    }
    const instance = receiver.type === 'call' ? constructedKey(receiver, facts) : facts.instances.get(object);
    if (instance) {
        return `${instance}.${attribute}`;
    }
    const binding = facts.bindings.get(object);
    if (binding) {
        return boundAttribute(binding, attribute, facts);
    }
    return facts.localNames.has(object) ? `${nameKey(object, facts)}.${attribute}` : null;
}

// ponytail: by convention a capitalized imported name is a class and a lowercase one a submodule
function boundAttribute(binding: PythonBinding, attribute: string, facts: Facts): string {
    const isClass = binding.name !== null && /^[A-Z]/.test(binding.name);
    const module = binding.name === null || isClass ? binding.module : `${binding.module}.${binding.name}`;
    const prefix = pythonModuleKey(facts.context, module, binding.relative);
    return isClass ? `${prefix}#${binding.name}.${attribute}` : `${prefix}#${attribute}`;
}
