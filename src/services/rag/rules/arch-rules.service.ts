import type { Pool } from 'pg';
import { symbolsById, type SymbolRef } from '../impact/impact.service.ts';
import { clean, loadSources } from '../query.repository.ts';
import { readRules, type ArchRule } from './arch-rules.loader.ts';
import { findViolations, MAX_VIOLATIONS } from './arch-rules.repository.ts';

export interface RuleResult {
    readonly id: string;
    readonly description: string;
    readonly passed: boolean;
    readonly truncated: boolean;
    readonly violations: ReadonlyArray<{ readonly from: SymbolRef; readonly to: SymbolRef | null; readonly key: string | null }>;
}

/** Evaluates `.rag/arch-rules.yaml` of the workspace sources against every source. */
export async function checkArchRules(pool: Pool, ids?: readonly string[]): Promise<{ readonly rules: RuleResult[] }> {
    const sources = await loadSources(pool);
    const rules: ArchRule[] = [];
    for (const source of sources.filter((item) => item.kind === 'workspace')) {
        rules.push(...await readRules(source.root_path));
    }
    if (rules.length === 0) {
        throw new Error('No rules found. Add .rag/arch-rules.yaml to the workspace.');
    }
    const results: RuleResult[] = [];
    for (const rule of rules.filter((item) => !ids?.length || ids.includes(item.id))) {
        results.push(await evaluate(pool, rule, sources));
    }
    return { rules: results };
}

async function evaluate(pool: Pool, rule: ArchRule, sources: Awaited<ReturnType<typeof loadSources>>): Promise<RuleResult> {
    const found = await findViolations(pool, rule, sources);
    const kept = found.slice(0, MAX_VIOLATIONS);
    const ids = kept.flatMap((item) => item.toId ? [item.fromId, item.toId] : [item.fromId]);
    const symbols = await symbolsById(pool, sources, ids);
    return {
        id: rule.id,
        description: clean(rule.description ?? ''),
        passed: found.length === 0,
        truncated: found.length > MAX_VIOLATIONS,
        violations: kept.flatMap((item) => {
            const from = symbols.get(item.fromId);
            return from ? [{ from, to: symbols.get(item.toId ?? '') ?? null, key: item.key ? clean(item.key) : null }] : [];
        })
    };
}
