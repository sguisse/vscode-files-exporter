import { join } from 'node:path';
import { Language, Parser, type Node } from 'web-tree-sitter';
import type { ParsedSymbol } from '../../../interfaces/rag/rag.interface.ts';
import { extractJava } from './java.analyzer.ts';
import type { ModuleContext } from './module-key.util.ts';
import { extractPython } from './python.analyzer.ts';
import { extractTs } from './ts.analyzer.ts';

/** Bump when extraction changes, so stored units are re-parsed. */
export const ANALYZER_VERSION = 't1-2';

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
}

export interface Analyzer {
    supports(language: string): boolean;
    analyze(content: string, language: string, context: ModuleContext): Analysis;
}

export async function createAnalyzer(assetsDir: string): Promise<Analyzer> {
    await Parser.init({ locateFile: (name: string) => join(assetsDir, name) });
    const grammars = new Map<string, Language>();
    for (const [language, support] of Object.entries(LANGUAGES)) {
        grammars.set(language, await Language.load(join(assetsDir, support.grammar)));
    }
    const parser = new Parser();
    return {
        supports: (language) => grammars.has(language),
        analyze: (content: string, language: string, context: ModuleContext): Analysis => {
            parser.setLanguage(grammars.get(language) ?? null);
            const tree = parser.parse(content);
            if (!tree) {
                throw new Error(`Parser returned no tree for ${context.relPath}`);
            }
            try {
                return { symbols: LANGUAGES[language].extract(tree.rootNode, context), partial: tree.rootNode.hasError };
            } finally {
                tree.delete();
            }
        }
    };
}
