import { join } from 'node:path';
import { Language, Parser, type Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { analyzeDocument } from './document.analyzer.ts';
import { isTestPath } from './facts.util.ts';
import { extractJava } from './java.analyzer.ts';
import type { ModuleContext } from './module-key.util.ts';
import { extractPython } from './python.analyzer.ts';
import { extractTs } from './ts.analyzer.ts';

/** Bump when extraction changes, so stored units are re-parsed. */
export const ANALYZER_VERSION = 't3-4';
const DOCUMENT_LANGUAGES = new Set(['config', 'sql', 'docs', 'iac']);
/** In a test file these relationships mean "tests". */
const TESTABLE_KINDS = new Set(['CALLS', 'IMPORTS', 'USES_TYPE', 'CALLS_REMOTE']);

interface LanguageSupport {
    readonly grammar: string;
    readonly extract: (root: Node, context: ModuleContext) => ParsedSymbol[];
}

const LANGUAGES: Readonly<Record<string, LanguageSupport>> = {
    typescript: { grammar: 'tree-sitter-typescript.wasm', extract: extractTs },
    tsx: { grammar: 'tree-sitter-tsx.wasm', extract: extractTs },
    javascript: { grammar: 'tree-sitter-javascript.wasm', extract: extractTs },
    java: { grammar: 'tree-sitter-java.wasm', extract: extractJava },
    python: { grammar: 'tree-sitter-python.wasm', extract: extractPython }
};

export interface Analysis {
    readonly symbols: ParsedSymbol[];
    readonly partial: boolean;
    /** Text the chunks are cut from, when it differs from the file. */
    readonly content?: string;
}

export interface Analyzer {
    /** Null when there is nothing to extract from this kind of file. */
    analyze(content: string, language: string, context: ModuleContext): Analysis | null;
}

function markTests(symbols: ParsedSymbol[], context: ModuleContext): ParsedSymbol[] {
    if (!isTestPath(context.relPath)) {
        return symbols;
    }
    return symbols.map((symbol) => ({
        ...symbol,
        links: symbol.links.map((item) => TESTABLE_KINDS.has(item.kind) ? { ...item, kind: 'TESTS' } : item)
    }));
}

/** Every symbol also answers to its file, which is what a document links. */
function definesFile(analysis: Analysis, context: ModuleContext): Analysis {
    const key = `file:${context.sourceId}/${context.relPath}`;
    return { ...analysis, symbols: analysis.symbols.map((symbol) => ({ ...symbol, defs: [...symbol.defs, key] })) };
}

export async function createAnalyzer(assetsDir: string): Promise<Analyzer> {
    await Parser.init({ locateFile: (name: string) => join(assetsDir, name) });
    const grammars = new Map<string, Language>();
    for (const [language, support] of Object.entries(LANGUAGES)) {
        grammars.set(language, await Language.load(join(assetsDir, support.grammar)));
    }
    const parser = new Parser();
    const parse = (content: string, language: string, context: ModuleContext): Analysis => {
        parser.setLanguage(grammars.get(language) ?? null);
        const tree = parser.parse(content);
        if (!tree) {
            throw new Error(`Parser returned no tree for ${context.relPath}`);
        }
        try {
            const symbols = markTests(LANGUAGES[language].extract(tree.rootNode, context), context);
            return { symbols, partial: tree.rootNode.hasError };
        } finally {
            tree.delete();
        }
    };
    return {
        analyze: (content: string, language: string, context: ModuleContext): Analysis | null => {
            if (DOCUMENT_LANGUAGES.has(language)) {
                const document = analyzeDocument(content, language, context);
                return document && definesFile({ ...document, partial: false }, context);
            }
            return grammars.has(language) ? definesFile(parse(content, language, context), context) : null;
        }
    };
}
