# 🧠 Local PostgreSQL RAG Integration Plan (v4) — `vscode-file-exporter`

- **Document ID:** `BMAD-RAG-PG-006`
- **Date:** 2026-12-29
- **Supersedes:** [v3](./rag-integration-master-plan-v3.md). Earlier: [v2](./rag-integration-master-plan-v2.md), [v1](./rag-integration-master-plan.md), [audit](./rag-integration-master-plan-revised.md).
- **Status:** Proposed. Ready to start Epic 0.
- **Scope:** Local developer use only. No CI service, no shared database.

**Evidence tags:** `[TESTED]` executed for this plan series · `[CODE]` read in this repository · `[DOC]` registry or official source · `[DESIGN]` not yet executed · `[VERIFY]` believed true, not checked.

---

## 📋 0. What changed from v3

| Owner decision | Consequence |
| :--- | :--- |
| Local PostgreSQL instead of embedded `PGlite` | No index service, IPC, custom lock or runtime download |
| One database per workspace repository | Isolation between projects |
| One schema per indexed path (source) | External repositories sit beside the workspace and can be queried together |
| Extra paths outside the workspace; the workspace may be a monorepo | New source and module model, new key scoping |
| The plugin manages the instance (initialize, start, stop, restart) | New server controller, with safeguards for shared instances |

Unchanged: snapshots are file manifests, code links to keys, one redaction gate, AI Chat finds files with a local model, Cytoscape later.

---

## 🏗️ 1. Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Webview: RAG tab and AI Chat"]
        Agent["External coding agent"]
    end
    subgraph Processes["Processes using the same core library"]
        Host["Extension Host"]
        Worker["Parser worker thread"]
        Mcp["MCP stdio server"]
    end
    subgraph Server["Local PostgreSQL instance"]
        subgraph Db["Database: one per workspace repository"]
            Cat[("rag_catalog")]
            S1[("src schema: workspace")]
            S2[("src schema: backend path")]
            S3[("src schema: shared library path")]
        end
    end

    Web <--> Host
    Agent <--> Mcp
    Host <--> Worker
    Host --> Db
    Mcp --> Db

    classDef client fill:#DBEAFE,stroke:#1D4ED8,color:#1E3A8A
    classDef process fill:#F3E8FF,stroke:#7E22CE,color:#3B0764
    classDef data fill:#DCFCE7,stroke:#15803D,color:#14532D
    class Web,Agent client
    class Host,Worker,Mcp process
    class Cat,S1,S2,S3 data
```

**Legend:** blue clients · purple processes · green data.

### 1.1 Invariants

| ID | Rule |
| :--- | :--- |
| AD-1 | One database per workspace repository. One schema per source. `rag_catalog` holds what is shared. |
| AD-2 | Processes connect to PostgreSQL directly. Parsing never runs on the Extension Host thread. |
| AD-3 | Facts are keyed by file path, content, analyzer versions and redaction ruleset version. |
| AD-4 | A snapshot is a list of file versions. No symbol or link is copied per snapshot. |
| AD-5 | Code links to keys, resolved at query time. An unmatched key is recorded, never guessed. |
| AD-6 | Every query has depth, row and time limits, plus a server `statement_timeout`. It says when it was cut. |
| AD-7 | Everything stored or sent to a model passes the redaction gate. |
| AD-8 | No execution of repository code without consent. No SQL from repository files. Schema names are generated and validated. |
| AD-9 | The index is a cache. Any database or schema can be dropped and rebuilt. |
| AD-10 | A source outside the workspace needs approval on this machine, and is read-only. |

### 1.2 Concurrency

Several VS Code windows and MCP servers may share a database.

- A sync takes `pg_advisory_xact_lock` on its source, so one writer per source at a time.
- A sync publishes its changes in one transaction, so readers never see half a snapshot.
- A client refuses to write when the database schema is newer than it understands.

---

## 🐘 2. PostgreSQL instance management

**Requirement:** PostgreSQL 15 or later with `pg_trgm`. `pgvector` is needed only from Epic 6. Your machine runs PostgreSQL 16 from Homebrew. The installed Homebrew `pgvector` supports only PostgreSQL **17 and 18** `[TESTED]`, so before Epic 6, move to one of those or build `pgvector` for 16. A dedicated instance is best initialized with 17 or 18 from the start.

### 2.1 Two modes

| Mode | What it is | Start and stop affect |
| :--- | :--- | :--- |
| `dedicated` (recommended default) | A cluster the plugin initializes for itself | RAG data only |
| `existing` | A server you already run, such as Homebrew on port 5432 | **Every database on that server** |

In `existing` mode, stop and restart first list the other databases and active sessions, then ask for typed confirmation.

### 2.2 Operations

| Operation | `pg_ctl` controller | Homebrew controller |
| :--- | :--- | :--- |
| Initialize | `initdb -D <data> --auth-local=peer --auth-host=scram-sha-256` | not offered |
| Start | `pg_ctl -D <data> -l <log> -w start` | `brew services start <formula>` |
| Stop | `pg_ctl -D <data> -m fast -w stop` | `brew services stop <formula>` |
| Restart | `pg_ctl -D <data> -m fast -w restart` | `brew services restart <formula>` |
| Reload | `pg_ctl -D <data> reload` | `pg_ctl reload` |
| Status | `pg_ctl status`, `pg_isready` | `brew services list`, `pg_isready` |

Choose the controller from how the server is run. Stopping a launchd-managed server with `pg_ctl` does not last, because launchd restarts it `[VERIFY]`.

| Data operation | Effect | Guard |
| :--- | :--- | :--- |
| Test connection | Version and extensions | none |
| Create database | New database and `rag_catalog` | none |
| Add source | New schema | approval for external paths |
| Rebuild source | Drop and recreate one schema | confirmation |
| Remove source | Drop one schema | confirmation |
| Drop database | Delete a RAG database | only `rag_` databases that contain `rag_catalog`; typed confirmation |
| Destroy instance | Stop and delete the data directory | `dedicated` only, marker file, typed confirmation |

No backup feature: the index is rebuilt instead. A major PostgreSQL upgrade means initialize and rebuild.

### 2.3 Dedicated instance defaults

- Data under `~/.vfe-rag/pg<major>/data`. Socket under `~/.vfe-rag/s`. Keep socket paths short: PostgreSQL rejects long ones `[TESTED]`.
- macOS and Linux: socket only (`listen_addresses = ''`) with `peer` authentication, so **no password exists** and the MCP server can connect without reading VS Code secrets.
- Windows: `127.0.0.1` with `scram-sha-256` and `pgpass` `[VERIFY]`.
- Binary directory, data path, host, port and role are machine-scoped settings. Passwords go to SecretStorage or `pgpass`, never `settings.json`.

### 2.4 Naming and roles

- Database: `rag_<slug>_<8 hex>` from the workspace repository identity.
- Schema: `src_<slug>_<8 hex>` from the source identity. Only `[a-z0-9_]`, at most 63 characters.
- `existing` mode needs a role with `CREATEDB`, not a superuser.
- The MCP server opens read-only sessions unless writes are enabled.

---

## 📂 3. Sources and monorepos

A **source** is one indexed path with its own schema.

- The workspace repository is always a source. Extra folders of a multi-root workspace are sources too.
- Add any other path from the RAG tab or a command.
- A team may propose paths in `.vscode/files-exporter.rag.json` using relative paths such as `../backend`. **A repository file never adds a path by itself:** each one is approved once on each machine. Otherwise a cloned repository could ask to index private folders.
- Paths are resolved to real paths. Refuse the filesystem root, the home directory, and sources nested inside one another.
- Nothing is written into a source. Each source applies its own ignore files.
- Each source follows its own Git branch and commit. A folder without Git syncs by file hash.
- Snippets and AI Chat attachments are allowed only inside workspace folders and approved sources.

### 3.1 Monorepo

One source, several **modules**, detected from `pom.xml`, `settings.gradle`, `package.json` workspaces, `pnpm-workspace.yaml`, `tsconfig` references and `pyproject.toml`. Modules serve as search filters, key scopes and T2 build roots.

### 3.2 Key scopes

Without scoping, two services with `server.port` or `GET /health` would appear linked.

| Key | Scope | Form |
| :--- | :--- | :--- |
| Java type and method | global | `java:com.acme.Order#find(String)` |
| Published package import | global | `ts:@acme/shared#formatPrice` |
| Relative import | source | `ts:<source>/<path>#name` |
| Configuration key | module | `config:<source>/<module>:server.port` |
| Database table | datasource | `table:<datasource>:orders` (default: the source) |
| HTTP endpoint | service | `http:<service>:GET /orders` and `http:*:GET /orders` |
| Event topic | global | `topic:orders` |

**Only a contract file (such as OpenAPI) defines an HTTP key, and only the service form. A handler feeds both forms (`EXPOSES`) and defines neither.** If handlers defined `*`, a change in one service would flag the handlers of every other service `[TESTED]`. A client whose target service is unknown links to `*` at lower confidence. The team file can name services and shared datasources.

---

## 🔍 4. Code coverage: Java, TypeScript, TSX, JavaScript, Python

| Tier | Java | TS / TSX | JavaScript | Python | When |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T0 Inventory** | path, module, language, hash, size, time | | | | Every sync |
| **T1 Syntax** (mandatory) | `tree-sitter-java` | `tree-sitter-typescript` | `tree-sitter-javascript` | `tree-sitter-python` | Changed files |
| **T2 Resolved** (opt-in) | `scip-java` | `scip-typescript` | `scip-typescript` | `scip-python` | On demand, per source |
| **T3 Framework and contracts** | Spring, JPA, Kafka, Feign | React, `fetch`/`axios`, Express, Nest, Next | `require`, `module.exports`, Express | FastAPI, Flask, Django, Celery, SQLAlchemy | Changed files |
| **T4 Test evidence** | JaCoCo | LCOV | LCOV | `coverage.py` | Import existing reports |

T3 also reads OpenAPI, AsyncAPI, protobuf, SQL migrations, configuration, Markdown and Mermaid.

On a 12-edge fixture, name matching found 6, SCIP with syntax scopes 11, both together 12 `[TESTED]`. Too small to choose tools; build a golden corpus.

- Anchor symbols on the **line and column of the name**: Tree-sitter and SCIP agree there `[TESTED]` for Java methods.
- Each overload answers to `#find(String)` and `#find/1`. Unknown argument types link to the arity key.
- Confidence: 5 contract, 4 SCIP, 3 language server, 2 syntax, 1 external tool or wildcard, 0 LLM.
- T2 runs on an unredacted private staging copy, and its output is redacted. It never runs inside a source.
- `scip-java` runs the build: it needs Workspace Trust, and **separate consent for each external source**.
- A failed analyzer reports a gap. It never produces substitute data.

---

## 🗄️ 5. Schema

### 5.1 Catalog, once per database

```sql
-- catalog.sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE SCHEMA IF NOT EXISTS rag_catalog;

CREATE TABLE IF NOT EXISTS rag_catalog.schema_migrations (
    schema_name  TEXT NOT NULL,
    version      INT  NOT NULL,
    checksum     TEXT NOT NULL,
    applied_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (schema_name, version)
);

CREATE TABLE IF NOT EXISTS rag_catalog.sources (
    source_id     TEXT PRIMARY KEY,
    schema_name   TEXT NOT NULL UNIQUE CHECK (schema_name ~ '^src_[a-z0-9_]{1,59}$'),
    root_path     TEXT NOT NULL UNIQUE,
    kind          TEXT NOT NULL CHECK (kind IN ('workspace', 'external')),
    service_name  TEXT,
    git_remote    TEXT,
    added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rag_catalog.modules (
    source_id   TEXT NOT NULL REFERENCES rag_catalog.sources ON DELETE CASCADE,
    module      TEXT NOT NULL,
    rel_path    TEXT NOT NULL,
    build_tool  TEXT,
    PRIMARY KEY (source_id, module)
);

-- consumes: the symbol depends on the key
-- provides: a behaviour change in the symbol changes what consumers of the key see
CREATE TABLE IF NOT EXISTS rag_catalog.link_kinds (
    kind  TEXT PRIMARY KEY,
    role  TEXT NOT NULL CHECK (role IN ('consumes', 'provides'))
);
INSERT INTO rag_catalog.link_kinds (kind, role) VALUES
    ('CALLS', 'consumes'), ('CALLS_REMOTE', 'consumes'), ('IMPORTS', 'consumes'),
    ('INHERITS', 'consumes'), ('IMPLEMENTS', 'consumes'), ('USES_TYPE', 'consumes'),
    ('READS_CONFIG', 'consumes'), ('CONSUMES_EVENT', 'consumes'), ('READS_TABLE', 'consumes'),
    ('CONFIGURED_BY', 'consumes'), ('DEPLOYED_BY', 'consumes'),
    ('TESTS', 'consumes'), ('DOCUMENTS', 'consumes'),
    ('EXPOSES', 'provides'), ('PRODUCES_EVENT', 'provides'),
    ('WRITES_TABLE', 'provides'), ('OVERRIDES', 'provides')
ON CONFLICT (kind) DO UPDATE SET role = EXCLUDED.role;
```

### 5.2 Source template, once per source

Run with `SET search_path = <source schema>, public`.

```sql
-- source.sql
CREATE TABLE IF NOT EXISTS chunks (
    chunk_sha        TEXT PRIMARY KEY,
    content          TEXT NOT NULL CHECK (length(content) <= 32000),
    redaction_count  INT  NOT NULL DEFAULT 0,
    search_tsv       TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX IF NOT EXISTS chunks_tsv ON chunks USING GIN (search_tsv);

-- unit_id = sha256(source_id, rel_path, content_sha, fingerprint)
CREATE TABLE IF NOT EXISTS units (
    unit_id       TEXT PRIMARY KEY,
    rel_path      TEXT NOT NULL,
    module        TEXT NOT NULL DEFAULT '',
    content_sha   TEXT NOT NULL,
    fingerprint   TEXT NOT NULL,
    language      TEXT NOT NULL,
    parse_status  TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok', 'partial', 'skipped', 'error')),
    parse_error   TEXT,
    UNIQUE (unit_id, rel_path)
);

-- symbol_id = sha256(unit_id, name_line, name_col): unique across sources
CREATE TABLE IF NOT EXISTS symbols (
    symbol_id       TEXT PRIMARY KEY,
    unit_id         TEXT NOT NULL REFERENCES units ON DELETE CASCADE,
    kind            TEXT NOT NULL,
    name            TEXT NOT NULL,
    qualified_name  TEXT NOT NULL,
    signature       TEXT,
    name_line       INT  NOT NULL,
    name_col        INT  NOT NULL,
    start_line      INT  NOT NULL,
    end_line        INT  NOT NULL,
    chunk_sha       TEXT REFERENCES chunks ON DELETE SET NULL,
    search_tokens   TEXT NOT NULL DEFAULT '',
    search_tsv      TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('simple', name), 'A') ||
                        setweight(to_tsvector('simple', qualified_name), 'B') ||
                        setweight(to_tsvector('simple', search_tokens), 'C')
                    ) STORED,
    UNIQUE (unit_id, name_line, name_col)
);
CREATE INDEX IF NOT EXISTS symbols_tsv ON symbols USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS symbols_qname ON symbols USING GIN (qualified_name public.gin_trgm_ops);

CREATE TABLE IF NOT EXISTS defs (
    symbol_id  TEXT NOT NULL REFERENCES symbols ON DELETE CASCADE,
    key        TEXT NOT NULL,
    PRIMARY KEY (symbol_id, key)
);
CREATE INDEX IF NOT EXISTS defs_key ON defs (key);

-- Whole-project (T2) runs; links with run_id NULL are per-file facts
CREATE TABLE IF NOT EXISTS analysis_runs (
    run_id        TEXT PRIMARY KEY,
    analyzer      TEXT NOT NULL,
    version       TEXT NOT NULL,
    manifest_sha  TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS links (
    symbol_id   TEXT     NOT NULL REFERENCES symbols ON DELETE CASCADE,
    key         TEXT     NOT NULL,
    kind        TEXT     NOT NULL REFERENCES rag_catalog.link_kinds,
    confidence  SMALLINT NOT NULL CHECK (confidence BETWEEN 0 AND 5),
    line        INT,
    run_id      TEXT REFERENCES analysis_runs ON DELETE CASCADE,
    UNIQUE NULLS NOT DISTINCT (symbol_id, key, kind, run_id)
);
CREATE INDEX IF NOT EXISTS links_key ON links (key);

-- 'commit' snapshots are immutable; each worktree has one mutable 'working' snapshot
CREATE TABLE IF NOT EXISTS snapshots (
    snapshot_id   TEXT PRIMARY KEY,
    worktree_id   TEXT NOT NULL,
    branch_name   TEXT NOT NULL DEFAULT '',
    commit_sha    TEXT NOT NULL DEFAULT '',
    kind          TEXT NOT NULL CHECK (kind IN ('commit', 'working')),
    generation    INT  NOT NULL DEFAULT 0,
    manifest_sha  TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_working_snapshot ON snapshots (worktree_id) WHERE kind = 'working';

CREATE TABLE IF NOT EXISTS snapshot_units (
    snapshot_id  TEXT   NOT NULL REFERENCES snapshots ON DELETE CASCADE,
    rel_path     TEXT   NOT NULL,
    unit_id      TEXT   NOT NULL,
    mtime_ms     BIGINT NOT NULL,
    size_bytes   BIGINT NOT NULL,
    PRIMARY KEY (snapshot_id, rel_path),
    FOREIGN KEY (unit_id, rel_path) REFERENCES units (unit_id, rel_path) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS snapshot_units_unit ON snapshot_units (unit_id);
```

Embeddings and summaries arrive in Epic 6 as a later migration, so `pgvector` is not needed before then. Create one partial HNSW index per model, and query with the same cast and literal model filter. Models above 4,000 dimensions cannot be indexed this way.

**Retention:** keep the working snapshot per worktree and five commit snapshots per branch. Delete unreferenced units, then unreferenced chunks.

### 5.3 Impact across sources

One statement per level covers every selected schema, so each branch uses its own indexes.

```ts
// impact.ts
export interface ImpactStepRow {
  readonly symbol_id: string;
  readonly schema_name: string;
  readonly via_symbol_id: string | null;
  readonly via_key: string;
  readonly kind: string;
  readonly confidence: number;
}

export interface ImpactHit {
  readonly symbolId: string;
  readonly schemaName: string;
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

const SCHEMA_NAME = /^src_[a-z0-9_]{1,59}$/;

/** Schema names cannot be bound as parameters, so only generated names are accepted. */
export function buildImpactStepSql(schemas: readonly string[]): string {
  const invalid = schemas.find((schema) => !SCHEMA_NAME.test(schema));
  if (schemas.length === 0 || invalid !== undefined) throw new Error(`Invalid source schema: ${invalid ?? '(none)'}`);
  // Seeds are contract changes (all roles); later levels only reach consumers
  const dirtyKeys = schemas.map((s) => `
    SELECT d.symbol_id AS via, d.key, $3::boolean AS all_roles
    FROM ${s}.defs d WHERE d.symbol_id = ANY($1::text[])
    UNION ALL
    SELECT l.symbol_id, l.key, FALSE
    FROM ${s}.links l JOIN rag_catalog.link_kinds k ON k.kind = l.kind
    WHERE l.symbol_id = ANY($1::text[]) AND k.role = 'provides'`);
  const hits = schemas.map((s) => `
    SELECT l.symbol_id, '${s}' AS schema_name, keys.via AS via_symbol_id, keys.key AS via_key, l.kind, l.confidence
    FROM keys
    JOIN ${s}.links l ON l.key = keys.key
    JOIN rag_catalog.link_kinds k ON k.kind = l.kind
    JOIN ${s}.symbols sym ON sym.symbol_id = l.symbol_id
    JOIN ${s}.snapshot_units su ON su.unit_id = sym.unit_id AND su.snapshot_id = ANY($4::text[])
    WHERE (keys.all_roles OR k.role = 'consumes') AND NOT (l.symbol_id = ANY($5::text[]))`);
  return `WITH keys AS (${dirtyKeys.join(' UNION ALL ')}
    UNION ALL SELECT NULL, seed_key, TRUE FROM unnest($2::text[]) AS seed_key),
  hits AS (${hits.join(' UNION ALL ')})
  SELECT DISTINCT ON (symbol_id) * FROM hits ORDER BY symbol_id, confidence DESC LIMIT $6`;
}

export async function computeImpact(query: StepQuery, stepSql: string, request: ImpactRequest): Promise<ImpactResult> {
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
    const { rows } = await query(stepSql, [
      frontier, seedKeys, depth === 1, request.snapshotIds, [...confidence.keys()], limit,
    ]);
    if (limitReached) return { hits, truncatedBy: rows.length > 0 ? limitReached : null };

    for (const row of rows.slice(0, room)) {
      const inherited = row.via_symbol_id === null ? 5 : confidence.get(row.via_symbol_id) ?? 5;
      const pathConfidence = Math.min(inherited, row.confidence);
      confidence.set(row.symbol_id, pathConfidence);
      hits.push({
        symbolId: row.symbol_id, schemaName: row.schema_name, viaSymbolId: row.via_symbol_id,
        viaKey: row.via_key, kind: row.kind, depth, pathConfidence,
      });
    }
    if (rows.length > room) return { hits, truncatedBy: 'nodes' };
    frontier = rows.map((row) => row.symbol_id);
    seedKeys = [];
  }
  return { hits, truncatedBy: null };
}
```

A contract change (table, endpoint, topic, interface) reaches both sides. A behaviour change in a producer, handler, writer or implementation reaches only consumers, so sibling implementations are not flagged. A seed is treated as a contract change, which over-reports for body-only edits.

---

## 🔌 6. MCP tools

Official TypeScript SDK (`@modelcontextprotocol/server` v2), stdio only. Test protocol `2026-07-28` and `2025-11-25` clients.

| Tool | Purpose | Epic |
| :--- | :--- | :--- |
| `rag_list_sources` | Sources, modules, sync state | 1 |
| `rag_check_freshness` | Commit drift, tier per language, unmatched keys | 1 |
| `rag_search` | Lexical and graph ranking | 1 |
| `rag_get_code_snippet` | Redacted chunks with `source:path:line` | 1 |
| `rag_blast_radius`, `rag_trace_call_path` | Impact and paths across sources | 3 |
| `rag_affected_tests` | Static links plus imported coverage | 3 |
| `rag_query_arch_rules` | Declarative rules | 4 |
| `rag_trigger_sync` | Opt-in write | 4 |

- `sources` and `module` are optional filters. The default is all approved sources.
- Every response carries freshness, checked for the cited files only.
- Repository text is wrapped as untrusted data.
- The server reads a connection profile without secrets from extension global storage. MCP tools cannot manage the instance, add sources or drop anything.
- Register through VS Code (`registerMcpServerDefinitionProvider` `[VERIFY]`); propose `mcp.json` changes in the diff editor for other agents.

---

## 💬 7. AI Chat: find needed files

1. **Epic 1, no LLM:** search plus one-hop expansion on the prompt; files are proposed with reasons and their source.
2. **Epic 5, local LLM:** a loopback model drives the read-only MCP tools, with step 1 as fallback. At most 5 turns, 25 files, 25 s after model load.

- [Reference injection](../../src/services/ai-chat/providers/reference-injection.service.ts) reads files raw today `[CODE]`. References with source `rag-mcp` attach **redacted** excerpts.
- `aiChat.targetsConfigPath` can be set by a workspace `[CODE]`: resolve the model URL at call time, allow loopback only, refuse redirects.
- Ollama and OpenAI-compatible providers send no tools today `[CODE]`.
- Unload only a model the retriever loaded; the current `disconnect()` unloads all `[CODE]`.
- Add `rag-mcp` to `AiChatExternalFileRef['source']` in [ai-chat.interface.ts](../../src/interfaces/ai-chat.interface.ts).

---

## 🛡️ 8. Security

**Redaction:** parse the original in memory, replace secrets with `[REDACTED:<rule_id>]` keeping line numbers, then cut chunks from the redacted text. Redact names, signatures and keys. Never store configuration values. On failure, emit nothing. A rule change re-analyzes all files.

**Settings:** instance and path settings declare `"scope": "machine"`. Declare `capabilities.untrustedWorkspaces` with `restrictedConfigurations`. Run PostgreSQL tools with argument arrays, never a shell string.

| Threat | L × I | Priority | Control |
| :--- | :---: | :---: | :--- |
| Secret leaves through snippet, attachment or log | 4×5=20 | P0 | Redaction gate |
| Hostile build runs during T2 | 4×5=20 | P0 | Trust and per-source consent |
| Stop, restart or drop damages other projects' databases | 3×5=15 | P1 | Guards in §2 |
| Repository file adds private folders as sources | 3×5=15 | P1 | Per-machine approval |
| Retriever sends content to a remote host | 3×5=15 | P1 | Loopback check |
| Prompt injection through repository text | 4×3=12 | P1 | Read-only tools, human review |
| Another local account connects to the server | 2×4=8 | P2 | Socket only, `peer` or `scram-sha-256` |

Owners and dates are assigned in the formal threat model (Epic 0). The redacted index is stored unencrypted: rely on disk encryption.

---

## 📦 9. Packaging and standards

- `pg` is pure JavaScript and bundles with webpack; mark `pg-native` external `[VERIFY]`.
- The five grammar files and the runtime total 4.3 MB uncompressed `[TESTED]`: **ship them in the VSIX**. No runtime download. Current VSIX: 6.4 MB.
- PostgreSQL is a prerequisite. The Installation Tower detects it and shows the install command for the platform.
- Bundles: extension, parser worker, MCP stdio entry.
- Add `eslint`, `typescript-eslint` and `npm run lint` `[CODE]`. Errors: `vscode` imports in core folders, complexity above 10, depth above 3, more than 3 parameters, `any`, floating promises. Typed rules need `parserOptions.projectService`.

**Toolchain** `[TESTED]`: VS Code 1.151.1 · Node 24.18.0 · npm 11.16.0 · Volta 2.0.2 · JDK Temurin 25.0.1 LTS · Maven 3.9.11 · PostgreSQL 16 (Homebrew); its `pgvector` package targets 17 and 18 only. `engines.vscode` is `^1.150.0`; align `@types/vscode` `[CODE]`.

**Technology radar:** TypeScript, JavaScript, Python are ADOPT. Java, NodeJS and MCP are ADOPT with exceptions. Managed PostgreSQL is ADOPT; a local instance has no entry of its own. Docker Desktop and Oracle Java SE are FORBIDDEN, and this design needs neither. `pgvector`, Tree-sitter, Cytoscape and Ollama were not found; SCIP was not checked.

**Build or reuse:** `graphify` and `codebase-memory-mcp` already extract graphs. Build what they lack: redaction, contract-aware impact across sources, export and AI Chat integration.

---

## 🚀 10. Roadmap

| Epic | Scope | Exit gate |
| :--- | :--- | :--- |
| **0 Prove** | Server controllers; database and schema provisioning; source registration; impact code; lint and `*.spec.ts` runner; golden corpus v0 with two sources and one monorepo; threat model in `_specs/` | Initialize, start, stop, restart on a temporary cluster; §5 scenarios pass in `npm test` |
| **1 First value** | T0 and T1 for TS, TSX, JS; workspace and external sources; redaction; sync; search and snippets; command-palette instance controls; AI Chat step 1 | Seeded secrets never appear; files proposed from two sources |
| **2 Languages** | T1 Java and Python; monorepo modules; opt-in T2 | Corpus floors per language; no duplicate symbols after T2 |
| **3 Impact** | T3 extractors; key scopes; impact, paths, affected tests; T4 | Front, back and shared-library scenarios pass from real source |
| **4 Hardening** | Git renames, retention, rules, hostile tests | §8 controls tested |
| **5 Control plane** | RAG tab, Dashboard and Installation Tower: all §2 operations, connection settings, sources and modules; status bar; AI Chat step 2 | Extension Development Host checks |
| **6 Semantics** | `pgvector`, embeddings, hybrid ranking, local summaries | Beats lexical plus graph on the evaluation set |
| **7 Parked** | Shared database | Only if requested |
| **8 Graph canvas** | Cytoscape, 250-node cap | Confirmed demand |

Targets `[DESIGN]`: search p95 under 400 ms; impact at depth 4 under 500 ms; syncing 50 changed files under 8 s.

---

## 🏁 11. Epic 0 kickoff prompt

```text
Repository: vscode-file-exporter.
Plan: docs/plans/rag-integration-master-plan-v4.md (sections 1, 2, 3, 5, 8, 10).

Implement Epic 0 only:
1. Add eslint, typescript-eslint, `npm run lint` and a *.spec.ts runner inside `npm test`.
2. Add catalog.sql, source.sql and impact.ts exactly as in section 5.
3. Add IRagServerController with a pg_ctl and a Homebrew implementation (section 2),
   and database and source provisioning with generated, validated names.
4. Tests use a temporary cluster created by initdb in a short temporary path, on a free port.
   Never create, stop or drop anything on a server that the tests did not start.
5. Cover: cross-source impact, monorepo config keys, HTTP service keys, source removal,
   advisory lock, statement_timeout, initialize/start/stop/restart.

Rules: no `vscode` imports in core folders; never replace a failed query with invented data;
report anything in the plan that does not work instead of working around it.
```

---

## 📎 12. Open questions

1. Default mode: a `dedicated` instance (recommended), or your existing Homebrew server on port 5432?
2. Is Windows support needed in the first release? `peer` authentication and Homebrew do not apply there.
3. Should a dedicated instance use PostgreSQL 17 or 18? Neither is installed yet, and `pgvector` needs one of them.
