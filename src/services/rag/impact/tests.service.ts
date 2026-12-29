import type { Pool } from 'pg';
import { isTestPath } from '../analyzers/facts.util.ts';
import { loadModules } from '../query.repository.ts';
import { coverageStatus, loadCoverage, type CoverageStatus } from './coverage.service.ts';
import { blastRadius, type BlastRadius, type ImpactTarget, type SymbolRef } from './impact.service.ts';

export interface AffectedTests {
    readonly tests: BlastRadius['hits'];
    /** Impacted code, with what the existing coverage reports say about it. */
    readonly code: ReadonlyArray<SymbolRef & { readonly coverage: CoverageStatus }>;
    readonly truncatedBy: BlastRadius['truncatedBy'];
}

/** Static `TESTS` links reachable from the target, plus imported coverage evidence. */
export async function affectedTests(pool: Pool, target: ImpactTarget): Promise<AffectedTests> {
    const radius = await blastRadius(pool, target, { maxDepth: 20, maxNodes: 500 });
    const modules = await loadModules(pool);
    const loaded = new Map<string, Awaited<ReturnType<typeof loadCoverage>>>();
    const code: Array<SymbolRef & { coverage: CoverageStatus }> = [];
    for (const symbol of [...radius.seeds, ...radius.hits]) {
        // A file symbol spans the whole file: its coverage would say nothing about the impacted part
        if (isTestPath(symbol.relPath) || symbol.kind === 'file') {
            continue;
        }
        const coverage = loaded.get(symbol.sourceId) ?? await loadCoverage(
            symbol.rootPath, modules.filter((item) => item.source_id === symbol.sourceId).map((item) => item.module));
        loaded.set(symbol.sourceId, coverage);
        code.push({ ...symbol, coverage: await coverageStatus(coverage, symbol) });
    }
    return { tests: radius.hits.filter((hit) => isTestPath(hit.relPath)), code, truncatedBy: radius.truncatedBy };
}
