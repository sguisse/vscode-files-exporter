import type { PoolClient } from 'pg';
import type { RagSource } from '../../interfaces/rag/rag.interface.ts';
import type { ModuleInfo } from './module.service.ts';

export async function writeModules(client: PoolClient, source: RagSource, modules: readonly ModuleInfo[]): Promise<void> {
    await client.query('DELETE FROM rag_catalog.modules WHERE source_id = $1', [source.sourceId]);
    await client.query(
        `INSERT INTO rag_catalog.modules(source_id, module, rel_path, build_tool)
         SELECT $1, path, path, tool FROM unnest($2::text[], $3::text[]) AS found(path, tool)`,
        [source.sourceId, modules.map((module) => module.path), modules.map((module) => module.buildTool)]
    );
}
