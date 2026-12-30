// Retrieval evaluation: each commit subject is a query, the source files it changed are the expected answer.
// Usage, from the repository root:
//   node --experimental-strip-types dev-tools/rag/eval-retrieval.ts [ref or folder] [embedding model] [summary model]
// A folder with a `<folder>.queries.json` next to it is scored on those questions instead, and its links
// between modules are printed: dev-tools/rag/tests/project-to-test
// An embedding model (served by Ollama on localhost) adds the hybrid rankers. To compare a ranking change,
// run with EVAL_SAVE=<file.json> before it and EVAL_BASE=<file.json> after it.
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { SyncJob } from '../../src/interfaces/rag/rag.interface.ts';
import { copyRagAssets, crossModuleRelations, syncInWorker } from '../../src/services/rag/corpus.util.ts';
import { blastRadius } from '../../src/services/rag/impact/impact.service.ts';
import { createReadOnlyPool, loadSources, search } from '../../src/services/rag/query.repository.ts';
import { suggestFiles } from '../../src/services/rag/suggest.service.ts';
import { startTestCluster } from '../../src/services/rag/test-cluster.util.ts';

const ref = process.argv[2] ?? '0a002f1';
const model = process.argv[3];
const summaryModel = process.argv[4];
const embedding = model ? { baseUrl: 'http://localhost:11434', model, summaryModel } : undefined;
const questions = `${ref}.queries.json`;
const project = existsSync(questions) ? ref : null;
const SOURCE = /^src\/.*\.(ts|js)$|^scripts\/[^/]*\.py$/;
const GENERATED = /(\.spec\.|\.test\.|\.min\.js$)/;

interface Case {
    readonly query: string;
    readonly expected: readonly string[];
}

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Commits of 1 to 6 source files still present at `ref`, with a subject descriptive enough to search for. */
function cases(): Case[] {
    if (project) {
        return (JSON.parse(readFileSync(questions, 'utf8')) as { queries: Case[] }).queries;
    }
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

type Results = Record<string, number[][]>;

/** Prints how each ranker moved against another, query by query. */
function compare(title: string, pairs: ReadonlyArray<readonly [string, number[][], number[][]]>): void {
    console.log(`\n${title}, mean [95 % interval]`);
    for (const [name, before, after] of pairs) {
        const gains = METRICS.map((metric, index) =>
            `${metric} ${interval(after.map((row, query) => row[index] - before[query][index]))}`);
        console.log(`${name.padEnd(28)}${gains.join('  ')}`);
    }
}

async function evaluate(pool: Pool): Promise<void> {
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
    console.log(`${all.length} queries from ${project ? questions : `commits up to ${ref}`}`);
    console.log(`ranker                      ${[...METRICS, 'p95 ms'].map((name) => name.padStart(10)).join('')}`);
    const results: Results = {};
    for (const [name, rank] of Object.entries(rankers)) {
        const rows = await score(all, rank);
        results[name] = rows;
        const values = METRICS.map((_, metric) => mean(rows.map((row) => row[metric])).toFixed(3).padStart(10));
        const slowest = Math.round(p95(rows.map((row) => row[METRICS.length])));
        console.log(`${name.padEnd(28)}${values.join('')}${String(slowest).padStart(10)}`);
    }
    if (embedding) {
        // Search falls back to words silently; identical scores mean the model never answered
        if (JSON.stringify(results['search (hybrid)'].map((row) => row.slice(0, METRICS.length)))
            === JSON.stringify(results['search (lexical)'].map((row) => row.slice(0, METRICS.length)))) {
            throw new Error('Hybrid search returned the lexical results: the embedding model did not answer.');
        }
        compare('hybrid minus lexical', [
            ['search', results['search (lexical)'], results['search (hybrid)']],
            ['+ RAG', results['+ RAG (lexical + graph)'], results['+ RAG (hybrid + graph)']]
        ]);
    }
    if (process.env.EVAL_BASE) {
        const base = JSON.parse(readFileSync(process.env.EVAL_BASE, 'utf8')) as Results;
        compare(`this run minus ${process.env.EVAL_BASE}`,
            Object.keys(results).filter((name) => base[name]).map((name) => [name, base[name], results[name]]));
    }
    if (process.env.EVAL_SAVE) {
        writeFileSync(process.env.EVAL_SAVE, JSON.stringify(results));
    }
}

/** The plan's other latency targets: impact at depth 4, and a sync after 50 files changed. */
async function latency(pool: Pool, job: SyncJob): Promise<void> {
    const [source] = await loadSources(pool);
    const sample = await pool.query<{ symbol_id: string }>(
        `SELECT symbol_id FROM ${source.schema_name}.symbols ORDER BY symbol_id LIMIT 300`);
    const times: number[] = [];
    const truncated: Record<string, number> = {};
    for (const { symbol_id: symbolId } of sample.rows) {
        const started = performance.now();
        const radius = await blastRadius(pool, { symbolId }, { maxDepth: 4 });
        times.push(performance.now() - started);
        if (radius.truncatedBy) {
            truncated[radius.truncatedBy] = (truncated[radius.truncatedBy] ?? 0) + 1;
        }
    }
    console.log(`\nimpact at depth 4, ${times.length} symbols: p95 ${Math.round(p95(times))} ms, truncated by`,
        truncated);
    const changed = git('ls-tree', '-r', '--name-only', ref).split('\n').filter((file) => SOURCE.test(file)).slice(0, 50);
    changed.forEach((file) => appendFileSync(join(corpus(job), file), '\n'));
    const started = Date.now();
    await syncInWorker(job);
    console.log(`incremental sync, ${changed.length} files changed: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

/** Summaries take a long time and a sleeping machine aborts requests: finished work is kept, so resume. */
async function syncFully(job: SyncJob): Promise<void> {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
        const [summary] = (await syncInWorker(job)).values();
        const minutes = ((Date.now() - started) / 60000).toFixed(1);
        console.log(`sync attempt ${attempt}, ${minutes} min`, summary);
        if (!summary.embeddingError && !summary.summaryError) {
            return;
        }
        // Scoring a partly embedded or partly summarised index would compare the wrong thing
        if (attempt === 5) {
            throw new Error(`Embedding did not complete: ${summary.embeddingError ?? summary.summaryError}`);
        }
    }
}

const corpus = (job: SyncJob): string => job.sources[0].rootPath;

const cluster = await startTestCluster();
try {
    const root = join(cluster.root, 'corpus');
    const assetsDir = join(cluster.root, 'assets');
    if (project) {
        cpSync(project, root, { recursive: true });
    } else {
        mkdirSync(root);
        execFileSync('git', ['archive', '-o', join(cluster.root, 'corpus.tar'), ref]);
        execFileSync('tar', ['-xf', join(cluster.root, 'corpus.tar'), '-C', root]);
    }
    await copyRagAssets(assetsDir);
    const job: SyncJob = {
        socketDir: cluster.socketDir, databaseName: 'rag_eval_0a1b2c3d', assetsDir,
        sources: [{ rootPath: root, kind: 'workspace' }], embedding
    };
    await syncFully(job);
    const pool = createReadOnlyPool(job);
    await evaluate(pool);
    if (project) {
        console.log('\nlinks between modules (from → to)');
        for (const link of await crossModuleRelations(pool)) {
            console.log(`${link.from}\n    → ${link.to}  (${link.via})`);
        }
    } else {
        // These targets are about this repository
        await latency(pool, job);
    }
    await pool.end();
} finally {
    await cluster.destroy();
}
