export interface RagServerStatus {
    readonly running: boolean;
    readonly ready: boolean;
    readonly pid: number | null;
    readonly pgVersion: string;
    readonly pgvectorAvailable: boolean;
    readonly dataDirBytes: number;
    readonly activeDatabaseCount: number;
}

export interface IRagServerController {
    initialize(): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    restart(): Promise<void>;
    reload(): Promise<void>;
    status(): Promise<RagServerStatus>;
    createDatabase(databaseName: string): Promise<void>;
    dropDatabase(databaseName: string, typedName: string): Promise<void>;
    createSourceSchema(databaseName: string, schemaName: string): Promise<void>;
    removeSourceSchema(databaseName: string, schemaName: string): Promise<void>;
}
