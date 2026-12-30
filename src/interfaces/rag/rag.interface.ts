export type SourceKind = 'workspace' | 'external';

export interface SourceRequest {
    readonly rootPath: string;
    readonly kind: SourceKind;
}

export interface RagSource extends SourceRequest {
    readonly sourceId: string;
    readonly schemaName: string;
}

/** Secret-free: everything a reader needs to reach the dedicated instance. */
export interface ConnectionProfile {
    readonly socketDir: string;
    readonly databaseName: string;
    /** Names the socket file; PostgreSQL's default when absent. */
    readonly port?: number;
}

/** Written by the extension for the MCP server. */
export interface McpProfile extends ConnectionProfile {
    /** Set when the user chose an embedding model: `rag_search` then ranks by meaning too. */
    readonly embedding?: EmbeddingEndpoint;
    readonly sync?: {
        /** Off by default: an agent may then not change the index. */
        readonly allowWriteTriggers: boolean;
        readonly workerPath: string;
        readonly assetsDir: string;
        /** Workspace folders and external sources approved on this machine. */
        readonly sources: readonly SourceRequest[];
    };
}

export interface EmbeddingEndpoint {
    /** An Ollama server on this machine. */
    readonly baseUrl: string;
    readonly model: string;
    /** When set, each chunk is described by this model before it is embedded. */
    readonly summaryModel?: string;
}

export interface SyncSummary {
    readonly sourceId: string;
    readonly files: number;
    readonly parsed: number;
    readonly reused: number;
    readonly errors: number;
    /** Set when the source was indexed but could not be embedded. */
    readonly embeddingError?: string;
    /** Set when some or all code got no summary; the next sync tries again. */
    readonly summaryError?: string;
    /** Compiler analyses that could not run. */
    readonly analysisGaps?: string[];
}

export type AnalyzerName = 'scip-typescript' | 'scip-python' | 'scip-java';

/** Present only when the user asked for a compiler analysis (T2). */
export interface AnalysisOptions {
    readonly trusted: boolean;
    /** Source roots the user allowed to be analysed. */
    readonly consented: readonly string[];
    /** The plugin's own `rag-staging` folder, where sources are copied and the copies removed. */
    readonly stagingDir: string;
    /** Absolute paths of the indexers; the others are looked up on `PATH`. */
    readonly tools: Partial<Record<AnalyzerName, string>>;
}

export interface SyncJob extends ConnectionProfile {
    readonly assetsDir: string;
    readonly sources: readonly SourceRequest[];
    /** Unset: no embeddings, search stays lexical. */
    readonly embedding?: EmbeddingEndpoint;
    readonly analysis?: AnalysisOptions;
}

export interface ParsedLink {
    readonly key: string;
    readonly kind: string;
    readonly confidence: number;
    readonly line: number;
}

export interface ParsedSymbol {
    readonly kind: string;
    readonly name: string;
    readonly qualifiedName: string;
    readonly signature: string;
    readonly nameLine: number;
    readonly nameCol: number;
    readonly startLine: number;
    readonly endLine: number;
    readonly defs: string[];
    readonly links: ParsedLink[];
}

export interface SearchHit {
    readonly sourceId: string;
    readonly rootPath: string;
    readonly symbolId: string;
    readonly kind: string;
    readonly name: string;
    readonly qualifiedName: string;
    readonly signature: string;
    readonly relPath: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly contentSha: string;
    readonly score: number;
}

export interface FileSuggestion {
    readonly sourceId: string;
    readonly rootPath: string;
    readonly relPath: string;
    readonly reason: string;
}
