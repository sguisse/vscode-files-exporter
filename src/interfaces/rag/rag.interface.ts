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
}

/** Written by the extension for the MCP server. */
export interface McpProfile extends ConnectionProfile {
    readonly sync?: {
        /** Off by default: an agent may then not change the index. */
        readonly allowWriteTriggers: boolean;
        readonly workerPath: string;
        readonly assetsDir: string;
        /** Workspace folders and external sources approved on this machine. */
        readonly sources: readonly SourceRequest[];
    };
}

export interface SyncSummary {
    readonly sourceId: string;
    readonly files: number;
    readonly parsed: number;
    readonly reused: number;
    readonly errors: number;
}

export interface SyncJob extends ConnectionProfile {
    readonly assetsDir: string;
    readonly sources: readonly SourceRequest[];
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
