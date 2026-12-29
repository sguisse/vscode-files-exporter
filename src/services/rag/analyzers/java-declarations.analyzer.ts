import type { Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { qualify, resolveTypeName, type JavaNames } from './java-names.analyzer.ts';
import { findAnnotation, valueKeys } from './spring.analyzer.ts';
import { children, declaredSymbol, link } from './symbol.util.ts';

const TYPE_KINDS: Readonly<Record<string, string>> = {
    class_declaration: 'class',
    interface_declaration: 'interface',
    enum_declaration: 'enum',
    record_declaration: 'record',
    annotation_type_declaration: 'annotation'
};

/** The type a member belongs to. */
export interface JavaType {
    readonly fqn: string;
    readonly qualifiedName: string;
    /** Field name to fully qualified type. */
    readonly fields: Map<string, string>;
    /** `@Value` field name to the configuration keys it holds. */
    readonly valueFields: Map<string, string[]>;
    readonly superclass: string | null;
    readonly supertypes: string[];
}

export interface JavaOwner {
    readonly symbol: ParsedSymbol;
    readonly type: JavaType | null;
}

interface Collector {
    readonly names: JavaNames;
    readonly symbols: ParsedSymbol[];
    readonly owners: Map<number, JavaOwner>;
}

export function collectJavaDeclarations(root: Node, names: JavaNames): Omit<Collector, 'names'> {
    const collector: Collector = { names, symbols: [], owners: new Map() };
    const declared = typeNodes(root, '');
    // Register every type first so that members can refer to types declared later in the file
    for (const { node, qualifiedName } of declared) {
        names.types.set(node.childForFieldName('name')?.text ?? '', qualify(names.packageName, qualifiedName));
    }
    for (const { node, qualifiedName } of declared) {
        addType(node, qualifiedName, collector);
    }
    return collector;
}

function body(node: Node): Node[] {
    const members = node.childForFieldName('body');
    return (members ? children(members) : []).flatMap((member) =>
        member.type === 'enum_body_declarations' ? children(member) : [member]);
}

function typeNodes(parent: Node, prefix: string): Array<{ node: Node; qualifiedName: string }> {
    const members = prefix ? body(parent) : children(parent);
    return members.filter((node) => TYPE_KINDS[node.type]).flatMap((node) => {
        const qualifiedName = `${prefix}${node.childForFieldName('name')?.text ?? ''}`;
        return [{ node, qualifiedName }, ...typeNodes(node, `${qualifiedName}.`)];
    });
}

/** `extends` and `implements` clauses, with the link kind each one produces. */
function supertypes(node: Node, names: JavaNames): Array<{ fqn: string; kind: string }> {
    return children(node).flatMap((clause) => {
        if (!['superclass', 'super_interfaces', 'extends_interfaces'].includes(clause.type)) {
            return [];
        }
        const kind = clause.type === 'super_interfaces' ? 'IMPLEMENTS' : 'INHERITS';
        const written = clause.type === 'superclass' ? children(clause) : children(children(clause)[0]);
        return written.flatMap((type) => {
            const fqn = resolveTypeName(type.text, names);
            return fqn ? [{ fqn, kind }] : [];
        });
    });
}

function addType(node: Node, qualifiedName: string, collector: Collector): void {
    const { names } = collector;
    const nameNode = node.childForFieldName('name');
    if (!nameNode) {
        return;
    }
    const parents = supertypes(node, names);
    const type: JavaType = {
        fqn: qualify(names.packageName, qualifiedName),
        qualifiedName,
        fields: fieldTypes(node, names),
        valueFields: valueFields(node),
        superclass: parents.find((parent) => parent.kind === 'INHERITS')?.fqn ?? null,
        supertypes: parents.map((parent) => parent.fqn)
    };
    const symbol = declaredSymbol({
        node, nameNode, kind: TYPE_KINDS[node.type], name: nameNode.text, qualifiedName, defs: [`java:${type.fqn}`]
    });
    const line = symbol.startLine;
    symbol.links.push(...parents.map((parent) => link(`java:${parent.fqn}`, parent.kind, line)));
    symbol.links.push(...[...type.fields.values()].map((fqn) => link(`java:${fqn}`, 'USES_TYPE', line)));
    collector.symbols.push(symbol);
    collector.owners.set(node.id, { symbol, type });
    for (const member of body(node)) {
        addMethod(member, type, collector);
    }
}

function fieldTypes(node: Node, names: JavaNames): Map<string, string> {
    const fields = new Map<string, string>();
    for (const member of body(node).filter((child) => child.type === 'field_declaration')) {
        const fqn = resolveTypeName(member.childForFieldName('type')?.text ?? '', names);
        const name = member.childForFieldName('declarator')?.childForFieldName('name')?.text;
        if (fqn && name) {
            fields.set(name, fqn);
        }
    }
    return fields;
}

function valueFields(node: Node): Map<string, string[]> {
    const fields = new Map<string, string[]>();
    for (const member of body(node).filter((child) => child.type === 'field_declaration')) {
        const annotation = findAnnotation(member, 'Value');
        const name = member.childForFieldName('declarator')?.childForFieldName('name')?.text;
        if (annotation && name) {
            fields.set(name, valueKeys(annotation));
        }
    }
    return fields;
}

export function parameters(node: Node): Array<{ name: string; type: string }> {
    const list = node.childForFieldName('parameters');
    return (list ? children(list) : []).map((parameter) => ({
        type: (parameter.childForFieldName('type') ?? children(parameter)[0])?.text ?? '',
        name: (parameter.childForFieldName('name') ?? children(parameter).pop())?.text ?? ''
    }));
}

function addMethod(node: Node, type: JavaType, collector: Collector): void {
    const isConstructor = node.type === 'constructor_declaration';
    const nameNode = node.childForFieldName('name');
    if (!nameNode || (!isConstructor && node.type !== 'method_declaration')) {
        return;
    }
    const args = parameters(node);
    const member = isConstructor ? '<init>' : nameNode.text;
    const signature = args.map((arg) => arg.type.replace(/<.*$/s, '')).join(',');
    const symbol = declaredSymbol({
        node, nameNode, kind: isConstructor ? 'constructor' : 'method', name: nameNode.text,
        qualifiedName: `${type.qualifiedName}.${nameNode.text}`,
        defs: [`java:${type.fqn}#${member}(${signature})`, `java:${type.fqn}#${member}/${args.length}`]
    });
    for (const written of [...args.map((arg) => arg.type), node.childForFieldName('type')?.text ?? '']) {
        const fqn = resolveTypeName(written, collector.names);
        if (fqn) {
            symbol.links.push(link(`java:${fqn}`, 'USES_TYPE', symbol.startLine));
        }
    }
    addOverrides({ node, symbol, type, suffix: `#${member}/${args.length}` });
    collector.symbols.push(symbol);
    collector.owners.set(node.id, { symbol, type });
}

/** An `@Override` method changes what callers of the supertype method see. */
function addOverrides(args: { node: Node; symbol: ParsedSymbol; type: JavaType; suffix: string }): void {
    const modifiers = children(args.node).find((child) => child.type === 'modifiers');
    const overrides = modifiers && children(modifiers).some((child) => child.childForFieldName('name')?.text === 'Override');
    // ponytail: without @Override an implementation is not linked to its interface
    for (const supertype of overrides ? args.type.supertypes : []) {
        args.symbol.links.push(link(`java:${supertype}${args.suffix}`, 'OVERRIDES', args.symbol.startLine));
    }
}
