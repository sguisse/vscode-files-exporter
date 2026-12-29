import { join, posix } from 'node:path';
import { Language, Parser, type Node } from 'web-tree-sitter';
import type { ParsedLink, ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { definitionKeys, ownModuleKey, type ModuleContext } from './module-key.util.ts';
import { collectDeclarations, type Declaration, type Declarations } from './ts-declarations.analyzer.ts';
import { children, collectImports, type Imports } from './ts-imports.analyzer.ts';

/** Bump when extraction changes, so stored units are re-parsed. */
export const TS_ANALYZER_VERSION = 'ts-1';
const GRAMMARS: Readonly<Record<string, string>> = {
    typescript: 'tree-sitter-typescript.wasm',
    tsx: 'tree-sitter-tsx.wasm',
    javascript: 'tree-sitter-javascript.wasm'
};
const SYNTAX_CONFIDENCE = 2;

export interface Analysis {
    readonly symbols: ParsedSymbol[];
    readonly partial: boolean;
}

export interface Analyzer {
    supports(language: string): boolean;
    analyze(content: string, language: string, context: ModuleContext): Analysis;
}

interface FileFacts {
    readonly context: ModuleContext;
    readonly imports: Imports;
    readonly localNames: Set<string>;
}

interface Owned {
    readonly symbol: ParsedSymbol;
    readonly className: string | null;
}

interface LinkScope {
    readonly facts: FileFacts;
    readonly owners: Map<number, Owned>;
}

export async function createTsAnalyzer(assetsDir: string): Promise<Analyzer> {
    await Parser.init({ locateFile: (name: string) => join(assetsDir, name) });
    const languages = new Map<string, Language>();
    for (const [language, file] of Object.entries(GRAMMARS)) {
        languages.set(language, await Language.load(join(assetsDir, file)));
    }
    const parser = new Parser();
    return {
        supports: (language) => languages.has(language),
        analyze: (content: string, language: string, context: ModuleContext): Analysis => {
            parser.setLanguage(languages.get(language) ?? null);
            const tree = parser.parse(content);
            if (!tree) {
                throw new Error(`Parser returned no tree for ${context.relPath}`);
            }
            try {
                return { symbols: extract(tree.rootNode, context), partial: tree.rootNode.hasError };
            } finally {
                tree.delete();
            }
        }
    };
}

function extract(root: Node, context: ModuleContext): ParsedSymbol[] {
    const imports = collectImports(root, context);
    const declarations = collectDeclarations(root);
    const localNames = new Set(declarations.list.map((item) => item.qualifiedName));
    const facts: FileFacts = { context, imports, localNames };
    const file = fileSymbol(root, facts);
    const owners = new Map<number, Owned>();
    const symbols = declarations.list.map((declaration) => {
        const symbol = declarationSymbol(declaration, declarations, context);
        const className = declaration.kind === 'method' ? declaration.qualifiedName.split('.')[0] : null;
        owners.set(declaration.node.id, { symbol, className });
        return symbol;
    });
    linkReferences(root, { symbol: file, className: null }, { facts, owners });
    return [file, ...symbols].map(deduplicate);
}

/** Carries top-level imports and any code outside a declaration. */
function fileSymbol(root: Node, facts: FileFacts): ParsedSymbol {
    const { context, imports } = facts;
    const links: ParsedLink[] = [];
    for (const binding of imports.bindings.values()) {
        if (binding.name !== null) {
            links.push(link(`${binding.module}#${binding.name}`, 'IMPORTS', binding.line));
        }
    }
    const defs: string[] = [];
    for (const item of imports.reExports) {
        links.push(link(`${item.module}#${item.name}`, 'IMPORTS', item.line));
        defs.push(...definitionKeys(context, item.exportedAs, true));
    }
    return {
        kind: 'file', name: posix.basename(context.relPath), qualifiedName: context.relPath, signature: '',
        nameLine: 1, nameCol: 0, startLine: 1, endLine: root.endPosition.row + 1, defs, links
    };
}

function declarationSymbol(declaration: Declaration, declarations: Declarations, context: ModuleContext): ParsedSymbol {
    const { node, nameNode, kind, qualifiedName } = declaration;
    const [owner, member] = qualifiedName.split('.');
    const defs = definitionKeys(context, qualifiedName, false);
    for (const exported of declarations.exports.get(owner) ?? []) {
        defs.push(...definitionKeys(context, member ? `${exported}.${member}` : exported, true));
    }
    return {
        kind,
        name: member ?? qualifiedName,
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

/** Attributes each reference to the innermost enclosing declaration. Iterative: ASTs can be very deep. */
function linkReferences(root: Node, file: Owned, scope: LinkScope): void {
    const stack: Array<[Node, Owned]> = [[root, file]];
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
        const [node, inherited] = entry;
        const owned = scope.owners.get(node.id) ?? inherited;
        for (const [target, kind] of references(node)) {
            const key = resolveKey(target, owned.className, scope.facts);
            if (key) {
                owned.symbol.links.push(link(key, kind, node.startPosition.row + 1));
            }
        }
        stack.push(...children(node).map((child): [Node, Owned] => [child, owned]));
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

function resolveKey(target: Node, className: string | null, facts: FileFacts): string | null {
    if (target.type === 'member_expression') {
        return resolveMember(target, className, facts);
    }
    const binding = facts.imports.bindings.get(target.text);
    if (binding) {
        return `${binding.module}#${binding.name ?? 'default'}`;
    }
    return facts.localNames.has(target.text) ? `${ownModuleKey(facts.context)}#${target.text}` : null;
}

function resolveMember(target: Node, className: string | null, facts: FileFacts): string | null {
    const object = target.childForFieldName('object')?.text ?? '';
    const property = target.childForFieldName('property')?.text ?? '';
    if (object === 'this' && className) {
        return `${ownModuleKey(facts.context)}#${className}.${property}`;
    }
    const binding = facts.imports.bindings.get(object);
    if (binding) {
        return `${binding.module}#${binding.name === null ? property : `${binding.name}.${property}`}`;
    }
    return facts.localNames.has(object) ? `${ownModuleKey(facts.context)}#${object}.${property}` : null;
}

function link(key: string, kind: string, line: number): ParsedLink {
    return { key, kind, line, confidence: SYNTAX_CONFIDENCE };
}

function deduplicate(symbol: ParsedSymbol): ParsedSymbol {
    const links = new Map(symbol.links.map((item) => [`${item.kind}\0${item.key}`, item]));
    return { ...symbol, defs: [...new Set(symbol.defs)], links: [...links.values()] };
}
