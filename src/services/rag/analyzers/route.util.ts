import type { Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { normalizePath, serverFacts } from './facts.util.ts';
import type { ModuleContext } from './module-key.util.ts';
import { declaredSymbol, factLinks, visitOwned } from './symbol.util.ts';

export interface RouteSymbol {
    readonly node: Node;
    readonly symbol: ParsedSymbol;
    readonly handlers: readonly Node[];
}

export interface FoundRoute {
    readonly method: string;
    readonly path: string;
    readonly handlers: Node[];
}

/**
 * One symbol per route registration, so that changing a handler reaches only the clients of its route,
 * even when the handler lives in another file.
 */
export function routeSymbols(
    root: Node,
    context: ModuleContext,
    find: (node: Node) => FoundRoute | null
): RouteSymbol[] {
    const routes: RouteSymbol[] = [];
    visitOwned<null>(root, { file: null, owners: new Map() }, (node) => {
        const route = find(node);
        if (!route) {
            return;
        }
        const name = `${route.method} ${normalizePath(`/${route.path}`.replace(/^\/+/, '/')) ?? route.path}`;
        const symbol = declaredSymbol({ node, nameNode: node, kind: 'route', name, qualifiedName: name, defs: [] });
        symbol.links.push(...factLinks(serverFacts(context, route.method, route.path), symbol.startLine));
        routes.push({ node, symbol, handlers: route.handlers });
    });
    return routes;
}
