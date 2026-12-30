export type Psql = (sql: string) => Promise<string>;

export const sourceSchemas = ['src_front_12345678', 'src_back_12345678', 'src_shared_12345678'] as const;
export const snapshotIds = ['snap_front', 'snap_back', 'snap_shared'] as const;

export async function addSymbol(
    psql: Psql,
    { schema, symbolId, snapshotId }: { schema: string; symbolId: string; snapshotId: string }
): Promise<void> {
    await psql(`
        INSERT INTO ${schema}.units(unit_id, rel_path, content_sha, fingerprint, language)
        VALUES ('${symbolId}_unit', '${symbolId}.ts', 'sha', 'fp', 'typescript');
        INSERT INTO ${schema}.symbols(
            symbol_id, unit_id, kind, name, qualified_name, name_line, name_col, start_line, end_line
        ) VALUES (
            '${symbolId}', '${symbolId}_unit', 'method', '${symbolId}', '${symbolId}',
            1, 1, 1, 1
        );
        INSERT INTO ${schema}.snapshot_units(snapshot_id, rel_path, unit_id, mtime_ms, size_bytes)
        VALUES ('${snapshotId}', '${symbolId}.ts', '${symbolId}_unit', 1, 1)
    `);
}

export async function seedImpactGraph(psql: Psql): Promise<void> {
    await seedSources(psql);
    await seedSymbols(psql);
    await seedDefsAndLinks(psql);
    await seedAnalysisRuns(psql);
}

async function seedSources(psql: Psql): Promise<void> {
    const [front, back, shared] = sourceSchemas;
    const [frontSnapshot, backSnapshot, sharedSnapshot] = snapshotIds;
    await psql(`
        INSERT INTO rag_catalog.sources(source_id, schema_name, root_path, kind) VALUES
            ('front', '${front}', '/tmp/front', 'workspace'),
            ('back', '${back}', '/tmp/back', 'external'),
            ('shared', '${shared}', '/tmp/shared', 'external');
        INSERT INTO rag_catalog.modules(source_id, module, rel_path, build_tool) VALUES
            ('front', 'frontend', 'apps/front', 'npm'),
            ('back', 'backend', 'apps/back', 'maven');
    `);
    for (const [schema, snapshot, manifest] of [
        [front, frontSnapshot, 'front-manifest'],
        [back, backSnapshot, 'back-manifest'],
        [shared, sharedSnapshot, 'shared-manifest']
    ]) {
        await psql(`
            INSERT INTO ${schema}.snapshots(snapshot_id, worktree_id, kind, manifest_sha)
            VALUES ('${snapshot}', '${schema}', 'working', '${manifest}')
        `);
    }
}

async function seedSymbols(psql: Psql): Promise<void> {
    const [front, back, shared] = sourceSchemas;
    const [frontSnapshot, backSnapshot, sharedSnapshot] = snapshotIds;
    const symbolSets = [
        [front, frontSnapshot, [
            'front-import', 'front-http-client', 'front-http-handler', 'front-module-config'
        ]],
        [back, backSnapshot, [
            'back-import', 'backend-http-handler', 'back-t2-live', 'back-t2-stale',
            'back-t2-unbound', 'back-t2-superseded', 'back-module-config'
        ]],
        [shared, sharedSnapshot, ['shared-change', 'root-config']]
    ] as const;
    for (const [schema, snapshotId, symbols] of symbolSets) {
        for (const symbolId of symbols) {
            await addSymbol(psql, { schema, symbolId, snapshotId });
        }
    }
}

async function seedDefsAndLinks(psql: Psql): Promise<void> {
    const [front, back, shared] = sourceSchemas;
    await psql(`
        INSERT INTO ${shared}.defs(symbol_id, key) VALUES
            ('shared-change', 'ts:@acme/shared#formatPrice'),
            ('root-config', 'config:workspace/:server.port');
        INSERT INTO ${front}.defs(symbol_id, key) VALUES
            ('front-module-config', 'config:workspace/frontend:server.port');
        INSERT INTO ${back}.defs(symbol_id, key) VALUES
            ('back-module-config', 'config:workspace/backend:server.port');
        INSERT INTO ${front}.links(symbol_id, key, kind, confidence) VALUES
            ('front-import', 'ts:@acme/shared#formatPrice', 'IMPORTS', 4),
            ('front-import', 'config:workspace/:server.port', 'READS_CONFIG', 1),
            ('front-import', 'config:workspace/frontend:server.port', 'READS_CONFIG', 1),
            ('front-http-client', 'http:*:GET /orders', 'CALLS_REMOTE', 1),
            ('front-http-handler', 'http:*:GET /orders', 'EXPOSES', 5);
        INSERT INTO ${back}.links(symbol_id, key, kind, confidence) VALUES
            ('back-import', 'ts:@acme/shared#formatPrice', 'IMPORTS', 3),
            ('back-import', 'config:workspace/:server.port', 'READS_CONFIG', 1),
            ('back-import', 'config:workspace/backend:server.port', 'READS_CONFIG', 1),
            ('backend-http-handler', 'http:backend:GET /orders', 'EXPOSES', 5),
            ('backend-http-handler', 'http:*:GET /orders', 'EXPOSES', 5);
    `);
}

async function seedAnalysisRuns(psql: Psql): Promise<void> {
    const [, back] = sourceSchemas;
    const [, backSnapshot] = snapshotIds;
    await psql(`
        INSERT INTO ${back}.analysis_runs(run_id, analyzer, version, manifest_sha) VALUES
            ('run_live', 'scip-java', '1', 'back-manifest'),
            ('run_stale', 'scip-stale', '1', 'old-manifest'),
            ('run_unbound', 'scip-unbound', '1', 'back-manifest'),
            ('run_superseded', 'scip-old', '1', 'back-manifest');
        INSERT INTO ${back}.snapshot_active_runs(snapshot_id, analyzer, run_id) VALUES
            ('${backSnapshot}', 'scip-java', 'run_live'),
            ('${backSnapshot}', 'scip-stale', 'run_stale');
        INSERT INTO ${back}.links(symbol_id, key, kind, confidence, run_id) VALUES
            ('back-t2-live', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_live'),
            ('back-t2-stale', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_stale'),
            ('back-t2-unbound', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_unbound'),
            ('back-t2-superseded', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_superseded');
    `);
}
