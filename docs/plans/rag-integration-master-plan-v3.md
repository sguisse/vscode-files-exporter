# 🧠 Local-First Evolutive RAG Integration Plan (v3) — `vscode-file-exporter`

- **Document ID:** `BMAD-RAG-PG-005`
- **Date:** 2026-12-29
- **Supersedes:** [v2.1](./rag-integration-master-plan-v2.md) (`BMAD-RAG-PG-004`). Earlier: [v1](./rag-integration-master-plan.md), [audit](./rag-integration-master-plan-revised.md).
- **Status:** Proposed. Ready to start Epic 0 (proof). Later epics depend on its results.
- **Scope:** Local developer use only. No CI service, no shared database, no multi-tenant features.

**Evidence tags:** `[TESTED]` executed for this plan series · `[CODE]` read in this repository · `[DOC]` registry or official source · `[DESIGN]` not yet executed · `[VERIFY]` believed true, not checked.

---

## 📋 0. Summary

A local index of the repository (symbols, references, redacted chunks) lets developers and coding agents find the right files, trace cross-language impact, and select affected tests. It lives in PostgreSQL (`PGlite`), is owned by one local service process, and is exposed through MCP and the AI Chat tab.

Four ideas carry the design:

1. **The index is a disposable cache.** It can always be rebuilt from the repository.
2. **Facts belong to a file version.** A snapshot is only a list of file versions, so nothing is copied per branch.
3. **Code links to keys, not to other code.** A topic, endpoint, table or method signature is a key. Links resolve at query time.
4. **Nothing leaves unredacted.** One redaction gate covers storage, MCP, AI Chat, logs and models.

### 0.1 Decisions

| Decision | Status |
| :--- | :--- |
| Local-only, per developer | Carried from v2 |
| `PGlite` primary; local PostgreSQL server optional | Carried from v2 |
| `engines.vscode` is `^1.150.0` | **Changed:** matches the current [package.json](../../package.json); v2 said `^1.151.0` |
| Java resolved analysis is local, opt-in, behind consent | Carried from v2 |
| Single lean VSIX plus verified runtime download | Carried from v2 |
| AI Chat finds files using a local LLM and the local MCP server | Carried from v2, with a deterministic path delivered first |
| Database lifecycle controls in Dashboard and Installation Tower | Carried from v1/v2, delivered in Epic 5 |
| `tenant_id` removed from the schema | **Changed:** no tenants; the cache can be rebuilt if that ever changes |
| Docker must not assume Docker Desktop | **Changed:** Docker Desktop is `FORBIDDEN` on the technology radar |

---

## 🏗️ 1. Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Webview: RAG tab and AI Chat"]
        Agent["External coding agent"]
    end
    subgraph Adapters["Thin adapters"]
        Host["Extension Host adapter: no SQL"]
        Mcp["MCP stdio server: official SDK"]
    end
    subgraph Service["Index service process: single owner"]
        Ipc["Local IPC with version handshake"]
        App["Sync, search, impact, rules"]
        Gate["Redaction gate"]
        Store[("PGlite")]
    end
    subgraph Workers["Analyzers"]
        T1["Syntax: in process"]
        T2["Resolved: child process, opt-in"]
    end
    Llm["Local LLM on loopback"]

    Web <--> Host
    Agent <--> Mcp
    Host <--> Ipc
    Mcp <--> Ipc
    Host <--> Llm
    Host <--> Mcp
    Ipc --> App
    App --> Workers
    Workers --> Gate
    Gate --> Store
    App --> Store

    classDef client fill:#DBEAFE,stroke:#1D4ED8,color:#1E3A8A
    classDef adapter fill:#F3E8FF,stroke:#7E22CE,color:#3B0764
    classDef service fill:#CCFBF1,stroke:#0F766E,color:#134E4A
    classDef worker fill:#FEF3C7,stroke:#B45309,color:#78350F
    class Web,Agent client
    class Host,Mcp,Llm adapter
    class Ipc,App,Gate,Store service
    class T1,T2 worker
```

**Legend:** blue clients · purple adapters and model · green index service · amber analyzers.

### 1.1 Invariants

| ID | Rule | Prevents |
| :--- | :--- | :--- |
| AD-1 | Only the index service opens the database. Every other process is an IPC client. | Silent write loss: `PGlite` has no directory lock `[TESTED]` |
| AD-2 | No SQL or WASM database work runs on the Extension Host thread. | Editor freeze `[TESTED]` |
| AD-3 | Analysis facts are keyed by file path, content, analyzer versions and redaction ruleset version. | Merged files, stale secrets |
| AD-4 | Snapshots reference file versions. No symbol or link is copied per snapshot. | 8.1 s and about 79 MB per snapshot in the v2 design at 400,000 edges `[TESTED]` |
| AD-5 | Links target keys and are resolved at query time. An unmatched key is recorded, never guessed. | Dangling and cross-snapshot edges |
| AD-6 | Every query is bounded by depth, rows and time, and says when it was cut. | Runaway queries: `statement_timeout` is not enforced by `PGlite` `[TESTED]` |
| AD-7 | Every byte leaving the index service or the retriever passes the redaction gate. | Secret disclosure |
| AD-8 | Nothing from the repository is executed without Workspace Trust and consent. No SQL comes from repository files. | Code and query injection |
| AD-9 | If the database fails to open or migrate, delete it and rebuild. | Corruption handling code that is never tested |

### 1.2 Service lifecycle

- **Single owner.** Node has no built-in file lock. Epic 0 must pick a mechanism that acquires atomically, releases on crash, and yields one owner under concurrent start. Candidates: Windows named pipe, Unix socket with a guarded stale-file cleanup, loopback port, or a native lock module.
- **Who starts it.** The extension or the MCP stdio entry, whichever comes first. It works when VS Code is closed.
- **Which Node.** The extension starts it with VS Code's own runtime (`ELECTRON_RUN_AS_NODE`) `[VERIFY]`. External agents use a launcher written to global storage.
- **Versions.** The handshake carries protocol and schema versions. An older service drains and exits when a newer client connects.
- **Stopping.** It exits after an idle timeout. A supervisor kills and restarts it if a query exceeds the hard time limit.
- **Location.** Data lives in extension global storage, never in the workspace.

---

## 🔍 2. Code coverage: Java, TypeScript, TSX, JavaScript, Python

| Tier | Java | TS / TSX | JavaScript | Python | When |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T0 Inventory** | all files: path, language, hash, size, time | | | | Every sync |
| **T1 Syntax** (mandatory) | `tree-sitter-java` | `tree-sitter-typescript` | `tree-sitter-javascript` | `tree-sitter-python` | Changed files |
| **T2 Resolved** (opt-in) | `scip-java` | `scip-typescript` | `scip-typescript` | `scip-python` | On demand, whole project |
| **T3 Framework and contracts** | Spring, JPA, Kafka, Feign | React, `fetch`/`axios`, Express, Nest, Next | `require`, `module.exports`, Express | FastAPI, Flask, Django, Celery, SQLAlchemy | Changed files |
| **T4 Test evidence** | JaCoCo | LCOV | LCOV | `coverage.py` | Import existing reports |

T3 also reads OpenAPI, AsyncAPI, protobuf, SQL migrations, configuration files, Markdown and Mermaid. Use `web-tree-sitter` with the official grammar packages: the `tree-sitter-wasms` bundle does not load with `web-tree-sitter` 0.27 `[TESTED]`.

### 2.1 What was measured

On a 12-edge fixture: name matching on syntax alone found 6, SCIP with syntax scopes found 11 (it missed CommonJS), and both together found 12 `[TESTED]`. The fixture is too small to choose tools. It justifies the golden corpus in Epic 0.

### 2.2 Rules for analyzers

- **Symbol anchor:** unit, **line and column of the name**. Declaration start lines differ: for an `@Override` Java method, Tree-sitter reports the annotation line and SCIP the name line `[TESTED]`.
- **Overloads:** each symbol answers to an exact key, `...#find(String)`, and an arity key, `...#find/1`. A call with unknown argument types links to the arity key and flags all candidates at lower confidence.
- **Confidence:** 5 contract, 4 SCIP, 3 language server, 2 syntax, 1 external tool, 0 LLM.
- **T2 staging:** copy the sources **unredacted** to a private directory in global storage, run there, redact the output, delete the copy. Redacted sources do not compile reliably, and `scip-typescript --infer-tsconfig` writes into its target `[TESTED]`.
- **T2 staleness:** each run records the snapshot manifest hash. A different hash means stale.
- **Consent:** `scip-java` runs the project build `[TESTED]`. It requires Workspace Trust and a dialog showing the exact command.
- **Python:** `scip-python` gives no enclosing ranges, so T1 scopes identify the caller `[TESTED]`.
- **Failure:** report a coverage gap. Never produce substitute data.

---

## 🗄️ 3. Schema

File: `src/services/rag/storage/migrations/001_init.sql`

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS rag_schema_migrations (
    version     INT PRIMARY KEY,
    checksum    TEXT NOT NULL,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rag_repositories (
    repo_id     TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    remote_url  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Redacted text only
CREATE TABLE IF NOT EXISTS rag_chunks (
    repo_id          TEXT NOT NULL REFERENCES rag_repositories ON DELETE CASCADE,
    chunk_sha        TEXT NOT NULL,
    content          TEXT NOT NULL CHECK (length(content) <= 32000),
    redaction_count  INT  NOT NULL DEFAULT 0,
    search_tsv       TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
    PRIMARY KEY (repo_id, chunk_sha)
);
CREATE INDEX IF NOT EXISTS rag_chunks_tsv ON rag_chunks USING GIN (search_tsv);

-- One analyzed version of one file.
-- unit_id = sha256(repo_id, rel_path, content_sha, fingerprint)
-- fingerprint = analyzer versions + redaction ruleset version
CREATE TABLE IF NOT EXISTS rag_units (
    repo_id       TEXT NOT NULL REFERENCES rag_repositories ON DELETE CASCADE,
    unit_id       TEXT NOT NULL,
    rel_path      TEXT NOT NULL,
    content_sha   TEXT NOT NULL,
    fingerprint   TEXT NOT NULL,
    language      TEXT NOT NULL,
    parse_status  TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok', 'partial', 'skipped', 'error')),
    parse_error   TEXT,
    PRIMARY KEY (repo_id, unit_id),
    UNIQUE (repo_id, unit_id, rel_path)
);

CREATE TABLE IF NOT EXISTS rag_symbols (
    repo_id         TEXT NOT NULL,
    symbol_id       TEXT NOT NULL,
    unit_id         TEXT NOT NULL,
    kind            TEXT NOT NULL,
    name            TEXT NOT NULL,
    qualified_name  TEXT NOT NULL,
    signature       TEXT,
    name_line       INT  NOT NULL,
    name_col        INT  NOT NULL,
    start_line      INT  NOT NULL,
    end_line        INT  NOT NULL,
    chunk_sha       TEXT,
    search_tokens   TEXT NOT NULL DEFAULT '',
    search_tsv      TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('simple', name), 'A') ||
                        setweight(to_tsvector('simple', qualified_name), 'B') ||
                        setweight(to_tsvector('simple', search_tokens), 'C')
                    ) STORED,
    PRIMARY KEY (repo_id, symbol_id),
    UNIQUE (repo_id, unit_id, name_line, name_col),
    FOREIGN KEY (repo_id, unit_id) REFERENCES rag_units (repo_id, unit_id) ON DELETE CASCADE,
    FOREIGN KEY (repo_id, chunk_sha) REFERENCES rag_chunks (repo_id, chunk_sha) ON DELETE SET NULL (chunk_sha)
);
CREATE INDEX IF NOT EXISTS rag_symbols_unit ON rag_symbols (repo_id, unit_id);
CREATE INDEX IF NOT EXISTS rag_symbols_tsv ON rag_symbols USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS rag_symbols_qname ON rag_symbols USING GIN (qualified_name gin_trgm_ops);

-- consumes: the symbol depends on the key
-- provides: a behaviour change in the symbol changes what consumers of the key see
CREATE TABLE IF NOT EXISTS rag_link_kinds (
    kind  TEXT PRIMARY KEY,
    role  TEXT NOT NULL CHECK (role IN ('consumes', 'provides'))
);
INSERT INTO rag_link_kinds (kind, role) VALUES
    ('CALLS', 'consumes'), ('CALLS_REMOTE', 'consumes'), ('IMPORTS', 'consumes'),
    ('INHERITS', 'consumes'), ('IMPLEMENTS', 'consumes'), ('USES_TYPE', 'consumes'),
    ('READS_CONFIG', 'consumes'), ('CONSUMES_EVENT', 'consumes'), ('READS_TABLE', 'consumes'),
    ('CONFIGURED_BY', 'consumes'), ('DEPLOYED_BY', 'consumes'),
    ('TESTS', 'consumes'), ('DOCUMENTS', 'consumes'),
    ('EXPOSES', 'provides'), ('PRODUCES_EVENT', 'provides'),
    ('WRITES_TABLE', 'provides'), ('OVERRIDES', 'provides')
ON CONFLICT (kind) DO UPDATE SET role = EXCLUDED.role;

-- Keys a symbol defines (its own contract)
CREATE TABLE IF NOT EXISTS rag_defs (
    repo_id    TEXT NOT NULL,
    symbol_id  TEXT NOT NULL,
    key        TEXT NOT NULL,
    PRIMARY KEY (repo_id, symbol_id, key),
    FOREIGN KEY (repo_id, symbol_id) REFERENCES rag_symbols (repo_id, symbol_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS rag_defs_symbol ON rag_defs (symbol_id);
CREATE INDEX IF NOT EXISTS rag_defs_key ON rag_defs (key);

-- Whole-project analyzer runs (T2); run_id NULL on links means per-file facts
CREATE TABLE IF NOT EXISTS rag_analysis_runs (
    repo_id       TEXT NOT NULL REFERENCES rag_repositories ON DELETE CASCADE,
    run_id        TEXT NOT NULL,
    analyzer      TEXT NOT NULL,
    version       TEXT NOT NULL,
    manifest_sha  TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (repo_id, run_id)
);

-- Keys a symbol refers to
CREATE TABLE IF NOT EXISTS rag_links (
    repo_id     TEXT     NOT NULL,
    symbol_id   TEXT     NOT NULL,
    key         TEXT     NOT NULL,
    kind        TEXT     NOT NULL REFERENCES rag_link_kinds,
    confidence  SMALLINT NOT NULL CHECK (confidence BETWEEN 0 AND 5),
    line        INT,
    run_id      TEXT,
    UNIQUE NULLS NOT DISTINCT (repo_id, symbol_id, key, kind, run_id),
    FOREIGN KEY (repo_id, symbol_id) REFERENCES rag_symbols (repo_id, symbol_id) ON DELETE CASCADE,
    FOREIGN KEY (repo_id, run_id) REFERENCES rag_analysis_runs (repo_id, run_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS rag_links_symbol ON rag_links (symbol_id);
CREATE INDEX IF NOT EXISTS rag_links_key ON rag_links (key);

-- A snapshot is a manifest. 'commit' snapshots are immutable.
-- Each worktree has one mutable 'working' snapshot with a generation counter.
CREATE TABLE IF NOT EXISTS rag_snapshots (
    repo_id       TEXT NOT NULL REFERENCES rag_repositories ON DELETE CASCADE,
    snapshot_id   TEXT NOT NULL UNIQUE,
    worktree_id   TEXT NOT NULL,
    branch_name   TEXT NOT NULL,
    commit_sha    TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('commit', 'working')),
    generation    INT  NOT NULL DEFAULT 0,
    manifest_sha  TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (repo_id, snapshot_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS rag_one_working_snapshot
    ON rag_snapshots (repo_id, worktree_id) WHERE kind = 'working';

CREATE TABLE IF NOT EXISTS rag_snapshot_units (
    repo_id      TEXT   NOT NULL,
    snapshot_id  TEXT   NOT NULL,
    rel_path     TEXT   NOT NULL,
    unit_id      TEXT   NOT NULL,
    mtime_ms     BIGINT NOT NULL,
    size_bytes   BIGINT NOT NULL,
    PRIMARY KEY (snapshot_id, rel_path),
    FOREIGN KEY (repo_id, snapshot_id) REFERENCES rag_snapshots (repo_id, snapshot_id) ON DELETE CASCADE,
    FOREIGN KEY (repo_id, unit_id, rel_path) REFERENCES rag_units (repo_id, unit_id, rel_path) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS rag_snapshot_units_unit ON rag_snapshot_units (repo_id, unit_id);

-- Vector indexes are created when a model is registered, not here
CREATE TABLE IF NOT EXISTS rag_embedding_models (
    model_id    TEXT PRIMARY KEY,
    dimensions  INT NOT NULL CHECK (dimensions BETWEEN 1 AND 4000)
);
CREATE TABLE IF NOT EXISTS rag_embeddings (
    repo_id    TEXT NOT NULL,
    chunk_sha  TEXT NOT NULL,
    model_id   TEXT NOT NULL REFERENCES rag_embedding_models ON DELETE CASCADE,
    embedding  halfvec NOT NULL,
    PRIMARY KEY (repo_id, chunk_sha, model_id),
    FOREIGN KEY (repo_id, chunk_sha) REFERENCES rag_chunks (repo_id, chunk_sha) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rag_summaries (
    repo_id         TEXT NOT NULL,
    chunk_sha       TEXT NOT NULL,
    model_id        TEXT NOT NULL,
    prompt_version  TEXT NOT NULL,
    summary         TEXT NOT NULL,
    PRIMARY KEY (repo_id, chunk_sha, model_id, prompt_version),
    FOREIGN KEY (repo_id, chunk_sha) REFERENCES rag_chunks (repo_id, chunk_sha) ON DELETE CASCADE
);

-- One breadth-first level of impact analysis. The caller drives the loop.
CREATE OR REPLACE FUNCTION rag_impact_step(
    p_snapshots  TEXT[],
    p_frontier   TEXT[],
    p_seed_keys  TEXT[],
    p_is_seed    BOOLEAN,
    p_visited    TEXT[],
    p_limit      INT
)
RETURNS TABLE (symbol_id TEXT, via_symbol_id TEXT, via_key TEXT, kind TEXT, confidence SMALLINT)
LANGUAGE sql STABLE AS $$
WITH keys AS (
    -- A changed seed is a contract change: every link to the keys it defines is affected
    SELECT d.symbol_id AS via, d.key, p_is_seed AS all_roles
    FROM rag_defs d WHERE d.symbol_id = ANY(p_frontier)
    UNION ALL
    -- A behaviour change only reaches consumers of the keys the symbol feeds
    SELECT l.symbol_id, l.key, FALSE
    FROM rag_links l JOIN rag_link_kinds k ON k.kind = l.kind
    WHERE l.symbol_id = ANY(p_frontier) AND k.role = 'provides'
    UNION ALL
    -- A changed contract given directly: topic, table, endpoint or config key
    SELECT NULL, seed_key, TRUE FROM unnest(p_seed_keys) AS seed_key
)
SELECT DISTINCT ON (l.symbol_id) l.symbol_id, keys.via, keys.key, l.kind, l.confidence
FROM keys
JOIN rag_links l ON l.key = keys.key
JOIN rag_link_kinds k ON k.kind = l.kind
JOIN rag_symbols s ON s.repo_id = l.repo_id AND s.symbol_id = l.symbol_id
JOIN rag_snapshot_units su
  ON su.repo_id = s.repo_id AND su.unit_id = s.unit_id AND su.snapshot_id = ANY(p_snapshots)
WHERE (keys.all_roles OR k.role = 'consumes')
  AND NOT (l.symbol_id = ANY(p_visited))
ORDER BY l.symbol_id, l.confidence DESC
LIMIT p_limit;
$$;
```

### 3.1 How links express the hard cases

| Change | Path | Why it is right |
| :--- | :--- | :--- |
| Config key | producer reads it → producer feeds topic → consumer → its test | Plain traversal |
| Java handler | feeds `http:GET ...` → TypeScript client | The OpenAPI definition is not flagged |
| Table migration | the migration **defines** `table:orders` → writers and readers | Contract change reaches both sides |
| Endpoint or topic contract | seed the key → handler or producer, and consumers | Same rule |
| One interface implementation | it feeds the interface method's key → callers | Sibling implementations also *feed* that key, so they are never flagged |
| Interface method | defines the key → callers and implementations | Contract change |

The last two rows need no special guard. A seed is treated as a contract change, which over-reports for body-only edits. That is the intended safe side.

### 3.2 Impact loop

File: `src/services/rag/impact.ts`

```ts
// impact.ts
export interface ImpactStepRow {
  readonly symbol_id: string;
  readonly via_symbol_id: string | null;
  readonly via_key: string;
  readonly kind: string;
  readonly confidence: number;
}

export interface ImpactHit {
  readonly symbolId: string;
  readonly viaSymbolId: string | null;
  readonly viaKey: string;
  readonly kind: string;
  readonly depth: number;
  readonly pathConfidence: number;
}

export interface ImpactRequest {
  readonly snapshotIds: readonly string[];
  readonly seedSymbolIds: readonly string[];
  readonly seedKeys: readonly string[];
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly timeBudgetMs: number;
}

export interface ImpactResult {
  readonly hits: readonly ImpactHit[];
  readonly truncatedBy: 'depth' | 'nodes' | 'time' | null;
}

type StepQuery = (sql: string, params: unknown[]) => Promise<{ rows: ImpactStepRow[] }>;

const STEP_SQL = 'SELECT * FROM rag_impact_step($1, $2, $3, $4, $5, $6)';

export async function computeImpact(query: StepQuery, request: ImpactRequest): Promise<ImpactResult> {
  const confidence = new Map<string, number>(request.seedSymbolIds.map((id) => [id, 5]));
  const hits: ImpactHit[] = [];
  const deadline = Date.now() + request.timeBudgetMs;
  let frontier: string[] = [...request.seedSymbolIds];
  let seedKeys: string[] = [...request.seedKeys];

  for (let depth = 1; frontier.length > 0 || seedKeys.length > 0; depth++) {
    const room = request.maxNodes - hits.length;
    const limitReached = depth > request.maxDepth ? 'depth' : room <= 0 ? 'nodes' : Date.now() > deadline ? 'time' : null;
    // Ask for one row more than fits, so truncation is detected rather than assumed
    const limit = limitReached ? 1 : room + 1;
    const { rows } = await query(STEP_SQL, [
      request.snapshotIds, frontier, seedKeys, depth === 1, [...confidence.keys()], limit,
    ]);
    if (limitReached) return { hits, truncatedBy: rows.length > 0 ? limitReached : null };

    for (const row of rows.slice(0, room)) {
      const inherited = row.via_symbol_id === null ? 5 : confidence.get(row.via_symbol_id) ?? 5;
      const pathConfidence = Math.min(inherited, row.confidence);
      confidence.set(row.symbol_id, pathConfidence);
      hits.push({
        symbolId: row.symbol_id, viaSymbolId: row.via_symbol_id, viaKey: row.via_key,
        kind: row.kind, depth, pathConfidence,
      });
    }
    if (rows.length > room) return { hits, truncatedBy: 'nodes' };
    frontier = rows.map((row) => row.symbol_id);
    seedKeys = [];
  }
  return { hits, truncatedBy: null };
}
```

### 3.3 Vector indexes

On registering a model, read the dimension from a probe embedding, then create one partial index. The application substitutes validated literals:

```text
CREATE INDEX ON rag_embeddings USING hnsw ((embedding::halfvec(<dims>)) halfvec_cosine_ops) WHERE model_id = '<model>';

SELECT chunk_sha FROM rag_embeddings WHERE model_id = '<model>'
ORDER BY embedding::halfvec(<dims>) <=> $1::halfvec(<dims>) LIMIT $2;
```

The query must use the same cast and literal filter, or the index cannot be used `[TESTED]`. On small tables the planner may still prefer a sequential scan, which is fine. Models above 4,000 dimensions cannot be indexed this way: `qwen3-embedding:latest` produces 4,096 and `nomic-embed-code` 3,584 `[DOC]`. Start with `nomic-embed-text` or `qwen3-embedding:0.6b` `[VERIFY]` dimensions at registration.

### 3.4 Retention

Keep the working snapshot per worktree and the last five commit snapshots per branch. Delete units no snapshot references, then chunks no symbol references.

---

## 🔌 4. MCP tools

Built on the official TypeScript SDK (`@modelcontextprotocol/server` v2), stdio only, never hand-written JSON-RPC. Test against protocol `2026-07-28` and `2025-11-25` clients.

| Tool | Purpose | Delivered |
| :--- | :--- | :--- |
| `rag_check_freshness` | Snapshot, commit drift, tier per language, T2 staleness, unmatched keys | Epic 1 |
| `rag_search` | Lexical and graph ranking; vectors from Epic 6 | Epic 1 |
| `rag_get_code_snippet` | Redacted chunks with `file:line` citations | Epic 1 |
| `rag_blast_radius` | `computeImpact` from symbols, keys or a git diff | Epic 3 |
| `rag_trace_call_path` | Bounded path between two symbols or keys | Epic 3 |
| `rag_affected_tests` | Static `TESTS` links plus imported coverage | Epic 3 |
| `rag_query_arch_rules` | Declarative rules compiled to parameterized queries | Epic 4 |
| `rag_trigger_sync` | Opt-in write, off by default | Epic 4 |

- Every tool takes `repo_id` and `snapshot_id`. When omitted and ambiguous, it fails rather than guesses. Cross-repository queries pass several snapshots.
- Every response carries freshness. The check compares time and size **only for files cited in the response**.
- Repository text is wrapped as untrusted data with a random boundary. This lowers injection risk; it does not remove it.
- **Registration:** the extension registers the server with VS Code (`registerMcpServerDefinitionProvider` `[VERIFY]`). For other agents it proposes `mcp.json` changes in the diff editor.

---

## 💬 5. AI Chat: find needed files

**Step 1 (Epic 1), no LLM.** A button runs search plus one-hop expansion on the prompt text and proposes files with reasons.

**Step 2 (Epic 5), local LLM.** A local model drives the same read-only MCP tools. Step 1 stays as the fallback.

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant Chat as AI Chat tab
    participant Host as Extension Host
    participant Llm as Local LLM
    participant Mcp as RAG MCP server

    Dev->>Chat: Find needed files
    Chat->>Host: prompt and token budget
    Host->>Host: verify the model endpoint is loopback
    loop at most 5 turns
        Host->>Llm: task and read-only tool schemas
        Llm-->>Host: tool calls
        Host->>Mcp: execute
        Mcp-->>Host: redacted results and freshness
    end
    Llm-->>Host: proposed files and reasons
    Host->>Host: validate paths and apply exclusions
    Host-->>Chat: chips with reason, staleness and tokens
    Dev->>Chat: review, then send
```

Requirements:

- **Redaction on attach.** Today, [reference injection](../../src/services/ai-chat/providers/reference-injection.service.ts) reads attached files raw from disk `[CODE]`. References with source `rag-mcp` must attach redacted excerpts. Attaching a whole file runs it through the gate first, including for upload-based providers.
- **Local means loopback.** `aiChat.targetsConfigPath` can be set by a workspace `[CODE]`, so a "local" target could be remote. Resolve the URL at call time, allow only loopback, and refuse redirects.
- **New work.** The Ollama and OpenAI-compatible providers send no tools today `[CODE]`. Add tool calling, check the model supports it, and fall back to Step 1.
- **Budgets.** 5 turns, 25 files, 25 s after the model is loaded, cancellable.
- **Unload** only a model the retriever loaded itself. The current `disconnect()` unloads every running Ollama model `[CODE]`.
- **Contract.** Add `rag-mcp` to `AiChatExternalFileRef['source']` in [ai-chat.interface.ts](../../src/interfaces/ai-chat.interface.ts).

---

## 🛡️ 6. Security

### 6.1 Redaction gate

1. Parse the **original** text in memory, so symbols and positions are exact.
2. Redact the whole file, replacing each secret with `[REDACTED:<rule_id>]` while keeping the number of lines.
3. Cut chunks by line range from the redacted text. Redact names, signatures and keys too.
4. Configuration **values** are never stored.
5. Rules: built-in detectors plus user rules, with a shared test corpus. A failure emits nothing.

Placeholders contain no counter, so identical input always gives identical hashes. Length is not preserved, so secret length does not leak. Changing the rules changes the fingerprint and re-analyzes every file.

### 6.2 Settings and trust

- RAG database, host, path, image and binary settings declare `"scope": "machine"`. Writing with `ConfigurationTarget.Global` alone does not stop workspace overrides.
- Declare `capabilities.untrustedWorkspaces` with `restrictedConfigurations`, including `aiChat.targetsConfigPath`.

### 6.3 Threats

Score is likelihood times impact: P0 16–25, P1 9–15, P2 4–8. Owners and due dates are assigned in the formal threat model (Epic 0).

| Threat | L × I | Priority | Control | Test |
| :--- | :---: | :---: | :--- | :--- |
| Secret leaves through snippet, attachment or log | 4×5=20 | P0 | §6.1, §5 | Seeded secrets on every exit |
| Hostile build runs during T2 | 4×5=20 | P0 | Trust and consent | Untrusted workspace |
| Retriever sends content to a remote host | 3×5=15 | P1 | Loopback check | Hostile targets file |
| Two writers corrupt the index | 3×4=12 | P1 | AD-1 | Concurrent start and crash |
| Prompt injection through repository text | 4×3=12 | P1 | Read-only tools, boundaries, human review | Injection corpus |
| Repository rules inject queries | 3×4=12 | P1 | Declarative rules only | Fuzzing |
| Tampered runtime download | 2×5=10 | P1 | Pinned version and integrity hash | Mismatch aborts |
| Another local user reads the socket | 2×4=8 | P2 | Socket permissions and token | Negative test |

---

## 📦 7. Packaging

- Three bundles: extension, index service, MCP stdio entry.
- [.vscodeignore](../../.vscodeignore) excludes `node_modules` `[CODE]`, so the database runtime and grammars are downloaded on first use into global storage. Source: the official npm registry tarballs, pinned by version and integrity hash. No build pipeline is needed. Support proxies and a manual folder for offline use.
- The current VSIX is 6.4 MB `[CODE]`. Set the limit after Epic 0 measures the three bundles.
- Bundled ONNX embeddings are **deferred**: the native runtime conflicts with a lean package.

---

## 📐 8. Coding standards

Errors: `vscode` imports in core folders, complexity above 10, depth above 3, more than 3 parameters, `any`, floating promises. Warnings with a ratchet: file 300, function 45 lines.

`eslint` and `typescript-eslint` must be added as development dependencies, with an `npm run lint` script `[CODE]`. Typed rules need type information:

```javascript
// eslint.config.mjs: add these blocks inside the existing exported array
{
  files: ['src/interfaces/rag/**/*.ts', 'src/services/rag/**/*.ts', 'src/mcp/**/*.ts', 'src/rag-service/**/*.ts'],
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  rules: {
    complexity: ['error', 10],
    'max-depth': ['error', 3],
    'max-params': ['error', 3],
    'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
    'max-lines-per-function': ['warn', { max: 45, skipBlankLines: true, skipComments: true }],
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-floating-promises': 'error',
    'no-restricted-imports': ['error', { paths: ['vscode'] }]
  }
}
```

---

## 🧰 9. Toolchain and technology radar

**Developer machine** `[TESTED]`: VS Code 1.151.1 · Node 24.18.0 · npm 11.16.0 · Volta 2.0.2 · active JDK Temurin 25.0.1 LTS (8, 11, 17, 21–24 also installed) · Maven 3.9.11. `scip-java` 0.14.2 indexed the fixture on JDK 25.

Align `@types/vscode` (still `^1.80.0`) with `engines.vscode` `[CODE]`.

| Technology | Radar |
| :--- | :--- |
| TypeScript, JavaScript, Python | ADOPT |
| Java, NodeJS, Model Context Protocol | ADOPT, with exceptions |
| Docker Desktop | **FORBIDDEN**. Use another container runtime, after checking it on the radar. |
| Oracle Java SE | **FORBIDDEN**. Use an OpenJDK build such as Temurin. |
| PGlite, pgvector, Tree-sitter, Cytoscape, Ollama | Not found: confirm with the radar owners |
| SCIP indexers | Not checked |

---

## ⚖️ 10. Build or reuse

`graphify` and `codebase-memory-mcp` already extract code graphs, and `graphify` found all 12 fixture edges `[TESTED]`. Build only what they do not provide: the redaction boundary, contract-aware impact, and integration with export and AI Chat. An adapter may import their edges at confidence 1. Sign this decision in Epic 0.

---

## 🚀 11. Roadmap

| Epic | Scope | Exit gate |
| :--- | :--- | :--- |
| **0 Prove** | Service and ownership; schema; impact loop; VSIX with downloaded runtime; lint and `*.spec.ts` runner; golden corpus v0; threat model in `_specs/`; build-or-reuse sign-off | 20 concurrent starts give one owner; restart after `kill -9` works; host lag stays under 50 ms during a heavy query; §3 scenarios pass in `npm test`; packaged VSIX starts the database |
| **1 First value** | T0 and T1 for TS, TSX, JS; redaction; sync; `rag_search`, `rag_get_code_snippet`, freshness; AI Chat Step 1 | Seeded secrets never appear; files are proposed on this repository |
| **2 Languages** | T1 Java and Python; opt-in T2; merge by name anchor | Corpus floors per language; no duplicate symbols after T2 |
| **3 Impact** | T3 extractors; impact, path and affected-test tools; T4 import | §3.1 scenarios pass end to end from real source |
| **4 Hardening** | Git rename and fallback handling; retention; rules; hostile tests | Security tests in §6.3 pass |
| **5 Control plane** | RAG tab, Installation Tower and Dashboard database controls (start, restart, stop, location, connection settings, test), status bar, AI Chat Step 2 | Extension Development Host checks; retriever beats Step 1 on the evaluation set |
| **6 Semantics** | Embeddings, hybrid ranking, local summaries | Improves on lexical plus graph |
| **7 Parked** | Shared or managed database | Only if team sharing is requested |
| **8 Graph canvas** | Cytoscape through a projection adapter, 250-node cap | Confirmed demand |

Deferred until a need is shown: community detection, ONNX, HTTP transport, language-server adapter, resource governor beyond a simple pause.

### 11.1 Targets `[DESIGN]`

| Measure | Target |
| :--- | :--- |
| Search p95, 100,000 symbols | under 400 ms |
| Impact, depth 4, 500 nodes, p95 | under 500 ms |
| Syntax sync, 50 changed files | under 8 s |
| Single-file update of the working snapshot | under 200 ms |
| Corpus, resolved tier | precision and recall 0.95 |
| Corpus, syntax tier | precision 0.90, recall 0.65 |

---

## 🏁 12. Epic 0 kickoff prompt

```text
Repository: vscode-file-exporter.
Plan: docs/plans/rag-integration-master-plan-v3.md (sections 1, 3, 6, 8, 11).

Implement Epic 0 only:
1. Add eslint, typescript-eslint, `npm run lint` (section 8) and a *.spec.ts runner inside `npm test`.
2. Add src/services/rag/storage/migrations/001_init.sql and src/services/rag/impact.ts exactly as in section 3.
3. Turn every row of section 3.1 into a test, plus: depth truncation, overload keys,
   identical files at two paths, chunk and repository deletion.
4. Build the index service entry with single ownership and a version handshake. No SQL in the Extension Host.
5. Test: concurrent start, crash recovery, host event-loop lag during a heavy query.
6. Add webpack entries and download the runtime by pinned version and integrity hash.

Rules: no `vscode` imports in core folders; never replace a failed analyzer or query with invented data;
report anything in the plan that does not work instead of working around it.
```

---

## 📎 13. Open questions for the owner

1. Keep `^1.150.0`, or is a lower floor needed for other editors? Check the minimum the MCP registration API requires.
2. Should Docker support ship at all, given the radar result? Recommendation: connect to an existing PostgreSQL server only, and start and stop only `PGlite`.
3. Do front-end and back-end live in separate repositories? If so, put cross-repository impact into Epic 3 tests.

---

## 🔁 Appendix: v2 findings and their resolution

| v2 finding | v3 resolution | Verified |
| :--- | :--- | :--- |
| Blast function could not run | SQL step plus application loop | §3 tests |
| Contract changes missed writers, handlers, producers | Link roles (§3.1) | §3 tests |
| Chunk and repository deletion failed | Column-list `SET NULL` | §3 tests |
| Identical files shared one symbol | Path in unit identity | §3 tests |
| Every snapshot copied all edges | Snapshots are manifests | §3 tests |
| Depth truncation and path confidence wrong | Handled in the loop | §3 tests |
| Tree-sitter and SCIP anchors differed | Anchor on the name position | Fixture |
| Rule changes did not re-redact | Ruleset in fingerprint | `[DESIGN]` |
| AI Chat attached raw files; "local" not enforced | §5 | `[DESIGN]` |
| Settings protection, lock, registration, lifecycle gaps | §1.2, §4, §6.2 | `[DESIGN]` |
| Freshness had no data to compare | `mtime_ms`, `size_bytes` | Schema only |
| Wrong toolchain and embedding dimensions | §9, §3.3 | `[TESTED]`, `[DOC]` |

Some v2 defects came from the earlier audit: a one-way rule for table and topic edges, a "redacted or staged copy" for indexers, and an "OS lock" with no mechanism.
