import type { Node } from 'web-tree-sitter';
import type { ParsedLink, ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import type { Fact } from './facts.util.ts';

const SYNTAX_CONFIDENCE = 2;

export function children(node: Node): Node[] {
    return node.namedChildren.filter((child): child is Node => child !== null);
}

/** Text of a named field, or ''. */
export function fieldText(node: Node | null | undefined, field: string): string {
    return node?.childForFieldName(field)?.text ?? '';
}

export function link(key: string, kind: string, line: number): ParsedLink {
    return { key, kind, line, confidence: SYNTAX_CONFIDENCE };
}

export function factLinks(facts: readonly Fact[], line: number): ParsedLink[] {
    return facts.map((fact) => ({ ...fact, line }));
}

export interface SymbolSpec {
    readonly node: Node;
    readonly nameNode: Node;
    readonly kind: string;
    readonly name: string;
    readonly qualifiedName: string;
    readonly defs: string[];
}

export function declaredSymbol(spec: SymbolSpec): ParsedSymbol {
    const { node, nameNode, kind, name, qualifiedName, defs } = spec;
    return {
        kind,
        name,
        qualifiedName,
        signature: node.text.split('\n')[0].slice(0, 300),
        nameLine: nameNode.startPosition.row + 1,
        nameCol: nameNode.startPosition.column,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        defs,
        links: []
    };
}

/** Carries top-level imports and any code outside a declaration. */
export function fileSymbol(root: Node, relPath: string): ParsedSymbol {
    return {
        kind: 'file', name: relPath.slice(relPath.lastIndexOf('/') + 1), qualifiedName: relPath, signature: '',
        nameLine: 1, nameCol: 0, startLine: 1, endLine: root.endPosition.row + 1, defs: [], links: []
    };
}

/** Visits every node with its innermost enclosing declaration. Iterative: ASTs can be very deep. */
export function visitOwned<T>(
    root: Node,
    scope: { readonly file: T; readonly owners: ReadonlyMap<number, T> },
    visit: (node: Node, owner: T) => void
): void {
    const stack: Array<[Node, T]> = [[root, scope.file]];
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
        const [node, inherited] = entry;
        const owner = scope.owners.get(node.id) ?? inherited;
        visit(node, owner);
        stack.push(...children(node).map((child): [Node, T] => [child, owner]));
    }
}

/** A symbol of a file without a syntax tree: a configuration key, an endpoint, a table. */
export function plainSymbol(spec: {
    readonly kind: string;
    readonly name: string;
    readonly defs: string[];
    readonly startLine: number;
    readonly endLine: number;
}): ParsedSymbol {
    const { kind, name, defs, startLine, endLine } = spec;
    return {
        kind, name, qualifiedName: name, signature: name, nameLine: startLine, nameCol: 0,
        startLine, endLine, defs, links: []
    };
}

export function deduplicate(symbol: ParsedSymbol): ParsedSymbol {
    const links = new Map(symbol.links.map((item) => [`${item.kind}\0${item.key}`, item]));
    return { ...symbol, defs: [...new Set(symbol.defs)], links: [...links.values()] };
}
