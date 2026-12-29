// Retrieval evaluation: each commit subject is a query, the source files it changed are the expected answer.
// Usage, from the repository root:
//   node --experimental-strip-types dev-tools/rag/eval-retrieval.ts [ref] [embedding model]
// An embedding model (served by Ollama on localhost) adds the hybrid rankers.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { copyRagAssets, syncInWorker } from '../../src/services/rag/corpus.util.ts';
import { createReadOnlyPool, search } from '../../src/services/rag/query.repository.ts';
import { suggestFiles } from '../../src/services/rag/suggest.service.ts';
import { startTestCluster } from '../../src/services/rag/test-cluster.util.ts';

const ref = process.argv[2] ?? '0a002f1';
const model = process.argv[3];
const embedding = model ? { baseUrl: 'http://localhost:11434', model } : undefined;
const SOURCE = /^src\/.*\.(ts|js)$|^scripts\/[^/]*\.py$/;
const GENERATED = /(\.spec\.|\.test\.|\.min\.js$)/;

interface Case {
    readonly query: string;
    readonly expected: readonly string[];
}

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Commits of 1 to 6 source files still present at `ref`, with a subject descriptive enough to search for. */
function cases(): Case[] {
    const present = new Set(git('ls-tree', '-r', '--name-only', ref).split('\n'));
    return git('log', ref, '--no-merges', '--format=@@%s', '--name-only').split('@@').slice(1).flatMap((block) => {
        const [subject, ...files] = block.split('\n').filter(Boolean);
        const query = subject.replace(/^\w+(\([^)]*\))?!?\s*:\s*/, '').replace(/\(Phase [^)]*\)/g, '');
        const expected = files.filter((file) => SOURCE.test(file) && !GENERATED.test(file) && present.has(file));
        return expected.length >= 1 && expected.length <= 6 && query.split(/\s+/).length >= 4
            ? [{ query, expected }] : [];
    });
}

async function searchFiles(pool: Pool, query: string, semantic?: typeof embedding): Promise<string[]> {
    const hits = await search(pool, { query, limit: 50, embedding: semantic });
    return [...new Set(hits.map((hit) => hit.relPath))];
}

const METRICS = ['recall@5', 'recall@10', 'hit@10', 'MRR'];

/** One row per query: recall at 5 and 10 files, any hit in 10, reciprocal rank, and the time taken. */
async function score(all: readonly Case[], rank: (query: string) => Promise<string[]>): Promise<number[][]> {
    const rows: number[][] = [];
    for (const { query, expected } of all) {
        const started = performance.now();
        const ranked = await rank(query);
        const elapsed = performance.now() - started;
        const recall = (k: number): number =>
            expected.filter((file) => ranked.slice(0, k).includes(file)).length / expected.length;
        const first = ranked.findIndex((file) => expected.includes(file));
        rows.push([recall(5), recall(10), recall(10) > 0 ? 1 : 0, first < 0 ? 0 : 1 / (first + 1), elapsed]);
    }
    return rows;
}

const p95 = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)];

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Paired bootstrap: the 95 % interval of the mean per-query difference. Excluding 0 means a real difference. */
function interval(differences: readonly number[]): string {
    let state = 1;
    const next = (): number => (state = (state * 48271) % 2147483647) % differences.length;
    const samples = Array.from({ length: 4000 }, () => mean(differences.map(() => differences[next()])));
    samples.sort((a, b) => a - b);
    const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(3)}`;
    return `${signed(mean(differences))} [${signed(samples[100])}, ${signed(samples[3899])}]`;
}

const cluster = await startTestCluster();
try {
    const corpus = join(cluster.root, 'corpus');
    const assetsDir = join(cluster.root, 'assets');
    mkdirSync(corpus);
    execFileSync('git', ['archive', '-o', join(cluster.root, 'corpus.tar'), ref]);
    execFileSync('tar', ['-xf', join(cluster.root, 'corpus.tar'), '-C', corpus]);
    await copyRagAssets(assetsDir);
    const profile = { socketDir: cluster.socketDir, databaseName: 'rag_eval_0a1b2c3d' };
    const started = Date.now();
    const summaries = await syncInWorker(
        { ...profile, assetsDir, sources: [{ rootPath: corpus, kind: 'workspace' }], embedding });
    console.log(`sync took ${Math.round((Date.now() - started) / 1000)} s`, [...summaries.values()]);
    const pool = createReadOnlyPool(profile);
    const all = cases();
    const suggested = async (query: string, semantic?: typeof embedding): Promise<string[]> =>
        (await suggestFiles(pool, query, semantic)).map((file) => file.relPath);
    const rankers: Record<string, (query: string) => Promise<string[]>> = {
        'search (lexical)': (query) => searchFiles(pool, query),
        '+ RAG (lexical + graph)': (query) => suggested(query)
    };
    if (embedding) {
        rankers['search (hybrid)'] = (query) => searchFiles(pool, query, embedding);
        rankers['+ RAG (hybrid + graph)'] = (query) => suggested(query, embedding);
    }
    console.log(`${all.length} queries from commits up to ${ref}`);
    console.log(`ranker                      ${[...METRICS, 'p95 ms'].map((name) => name.padStart(10)).join('')}`);
    const results: number[][][] = [];
    for (const [name, rank] of Object.entries(rankers)) {
        const rows = await score(all, rank);
        results.push(rows);
        const values = METRICS.map((_, metric) => mean(rows.map((row) => row[metric])).toFixed(3).padStart(10));
        const slowest = Math.round(p95(rows.map((row) => row[METRICS.length])));
        console.log(`${name.padEnd(28)}${values.join('')}${String(slowest).padStart(10)}`);
    }
    if (embedding) {
        console.log('\nhybrid minus lexical, mean [95 % interval]');
        for (const [name, lexical, hybrid] of [['search', 0, 2], ['+ RAG', 1, 3]] as const) {
            const gains = METRICS.map((metric, index) =>
                `${metric} ${interval(results[hybrid].map((row, query) => row[index] - results[lexical][query][index]))}`);
            console.log(`${name.padEnd(8)}${gains.join('  ')}`);
        }
    }
    await pool.end();
} finally {
    await cluster.destroy();
}
