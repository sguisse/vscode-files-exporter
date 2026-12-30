# 🧠 Local PostgreSQL 19 RAG Integration Plan (v5.1) — `vscode-file-exporter`

- **Document ID:** `BMAD-RAG-PG-008`
- **File Path:** `docs/plans/rag-integration-master-plan-v5.1.md`
- **Date:** 2026-12-29
- **Supersedes:** [v5](./rag-integration-master-plan-v5.md) (`BMAD-RAG-PG-007`). Earlier: [v4](./rag-integration-master-plan-v4.md), [v3](./rag-integration-master-plan-v3.md), [v2](./rag-integration-master-plan-v2.md), [v1](./rag-integration-master-plan.md), [audit](./rag-integration-master-plan-revised.md).
- **Status:** Frozen on 2026-12-30. Epics 0, 1, 3 and 4 implemented. Epic 2 implemented except precision/recall floors; `scip-java` not run. Epic 5 implemented, not yet checked in a real VS Code window. Epic 6 hybrid search implemented; summaries available as an option. Epics 7–8 not started. Open items are tracked in [rag-remaining-tasks.md](./rag-remaining-tasks.md). Details in [Implementation status](#-implementation-status-frozen-2026-12-30).
- **Scope:** Local developer workstation (macOS / Linux; no Windows in V1). Dedicated local PostgreSQL 19 + `pgvector` instance. No Neo4j, no Docker, no CI server, no shared database.

**Evidence tags:** `[TESTED]` executed for this plan series · `[CODE]` read in this repository · `[DOC]` registry or official source · `[DESIGN]` not yet executed · `[VERIFY]` believed true, not checked.

---

## 📋 0. Executive Summary & Changes

This v5.1 baseline defines the architecture, PostgreSQL 19 relational/vector schema, polyglot extraction strategy, security boundaries, engineering quality gates, and phased roadmap for integrating a local, tool-agnostic RAG knowledge graph into `vscode-file-exporter`. It uses one database per workspace repository and one schema per indexed source (workspace and approved external repositories) on a dedicated local PostgreSQL 19 + `pgvector` instance communicating strictly over Unix domain sockets (`peer` authentication, zero TCP ports, zero passwords). Developers control the instance, sources, and queries from the VS Code RAG Dashboard, Installation Tower, Status Bar, and AI Chat References bridge, while external coding agents consume redacted, freshness-verified context via an official MCP SDK v2 `stdio` server.

### 0.1 Owner Decisions

| Decision | Locked Choice | Architectural Consequence |
| :--- | :--- | :--- |
| **PostgreSQL mode** | **Dedicated instance only** | `PgCtlServerController` manages a dedicated cluster. No `brew services` controller and no connection to a shared server in V1. |
| **OS target (V1)** | **macOS / Linux only** (no Windows in V1) | 100% Unix Domain Socket (`listen_addresses = ''`) + `peer` authentication. Zero open TCP ports, zero passwords, zero `scram-sha-256` / `pgpass` code in V1. |
| **PostgreSQL engine** | **PostgreSQL 19 + `pgvector`** (already installed) | `CREATE EXTENSION vector` is validated in Epic 0 on the temporary test cluster. Explicit `pgBinDir` resolution + `pg_config` validation finds PostgreSQL 19 even though it is not on `PATH`. |

### 0.2 Nine BMAD Audit Fixes Integrated in v5

| # | Defect in v4 | Fix in v5 |
| :-- | :--- | :--- |
| 1 | `buildImpactStepSql` ignored `links.run_id` | Added `snapshot_active_runs`. Completed in v5.1 (see §0.3). |
| 2 | `DISTINCT ON (symbol_id) ... LIMIT $6` truncated on arbitrary SHA-256 hash order | Deduplicate in `best_per_symbol` CTE, then sort outer query by `ORDER BY confidence DESC, symbol_id ASC LIMIT $6`. |
| 3 | Multi-hop `computeImpact` ran separate autocommit queries (torn-read risk) | Entire BFS executes inside one `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` with transaction-local `statement_timeout`. |
| 4 | `symbols` `UNIQUE (unit_id, name_line, name_col)` collided on synthetic/generated symbols | Widened with `kind`. Completed with `name` in v5.1 (see §0.3). |
| 5 | `chunks.content CHECK (length <= 32000)` had no chunking model for files/symbols > 32 KB | Replaced single `symbols.chunk_sha` with ordered `symbol_chunks(symbol_id, chunk_index, chunk_sha)` for deterministic window splitting. |
| 6 | `snapshot_units` FK to `units` used `ON DELETE CASCADE` (GC could corrupt active snapshots) | Changed to `ON DELETE RESTRICT` so retention GC deletes expired `snapshots` first, then orphaned `units`, then orphaned `chunks`. |
| 7 | `PATH` ambiguity between installed PG 19 and Homebrew PG 16 | `PgCtlServerController` requires/resolves explicit `pgBinDir`, checks `pg_config --version` and `vector.control` in `pg_config --sharedir`. |
| 8 | Multi-window VS Code / MCP disruption on window close | `extension.deactivate()` never stops the dedicated PostgreSQL instance; only explicit user Stop does. |
| 9 | Monorepo root config inheritance & redaction drift visibility | Added root config key fallback (`config:<source>/:<key>`) and `redaction_ruleset_sha` in `rag_catalog.metadata` for immediate freshness alerts. |

### 0.3 v5.1 Corrections

Each row was reproduced against v5 on PostgreSQL 19, except where marked `[DESIGN]`.

| # | Defect in v5 | Correction |
| :-- | :--- | :--- |
| 1 | Getter and setter on one Lombok field still collided | `name` is part of the symbol key and of `symbol_id` |
| 2 | The query never read `snapshot_active_runs`; a stale run passed by id was accepted | The `live_runs` view selects bound runs whose `manifest_sha` matches the snapshot. `activeRunIds` is removed. |
| 3 | Exceeding the time budget threw an error | Returns the hits so far with `truncatedBy: 'time'` |
| 4 | `initdb --no-locale` broke lowercase and trigrams for accented text | Built-in `C.UTF-8` locale provider |
| 5 | The documented `initdb` left `trust` rules for TCP | `--auth-host=reject` |
| 6 | `existing` mode failed for a non-superuser, and needed passwords V1 does not have | Mode removed from V1 |
| 7 | "Destroy instance" deleted outside the workspace, against the removal guardrail in [AGENTS.md](../../AGENTS.md) | Operation removed |
| 8 | Superseded T2 runs and their links were never collected | Added to retention GC (§5.2) |
| 9 | Root configuration fallback did not say which keys a reader links `[DESIGN]` | Rule added in §3.1 |
| 10 | Build-or-reuse, risk scores and unlisted radar entries had been dropped | Restored in §8 and §9 |

---

## 🏗️ 1. Architecture

```mermaid
flowchart TB
    subgraph Clients["Layer 1: Clients & Presentation (Zero Node/SQL)"]
        Web["Webview: RAG Tab<br/>(Dashboard & DB Controls | Installation Tower | Query Console)"]
        AIChat["Webview: AI Chat Tab<br/>(References -> Redacted RAG Subgraph)"]
        Agent["External Coding Agents<br/>(Copilot | Claude Code | Cursor | Gemini CLI)"]
        CytoscapeUI["[Future Epic 8] Cytoscape.js Graph RAG Canvas<br/>(Interactive Blast Radius & Subgraph Explorer)"]
    end

    subgraph Processes["Layer 2: Local Processes (Shared VS Code-Agnostic Core Library)"]
        Host["VS Code Extension Host<br/>(Thin IPC RagHandler | Status Bar | PgCtlController)"]
        Worker["Parser Worker Thread<br/>(T0–T4 Analyzers | Redaction Gate — Zero Host Blocking)"]
        Mcp["Official MCP SDK v2 Server<br/>(stdio | Read-Only Default | Nonce Quarantine)"]
    end

    subgraph Server["Layer 3: Dedicated Local PostgreSQL 19 + pgvector (Unix Socket / peer)"]
        subgraph Db["Database: rag_<slug>_<8hex> (One per Workspace Repository)"]
            Cat[("rag_catalog<br/>sources · modules · link_kinds · metadata")]
            S1[("src_<ws> schema<br/>Workspace Repository / Monorepo")]
            S2[("src_<ext1> schema<br/>Approved External Backend (RO)")]
            S3[("src_<ext2> schema<br/>Approved Shared Library (RO)")]
        end
    end

    subgraph Legend["🎨 Legend — Color by Architectural Concern"]
        direction LR
        L1["Clients & Webview UI"]
        L2["Host, Worker & MCP Processes"]
        L3["PostgreSQL 19 Storage & Schemas"]
        L4["Future Graph RAG (Cytoscape.js)"]
    end

    Web & AIChat <--> Host
    CytoscapeUI -.->|"Cytoscape JSON { nodes, edges }"| Host
    Agent <-->|"stdio JSON-RPC"| Mcp
    Host <--> Worker
    Host -->|"Unix Socket (peer)"| Db
    Worker -->|"Unix Socket (peer)"| Db
    Mcp -->|"Unix Socket (peer, RO)"| Db

    classDef client fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A
    classDef process fill:#F3E8FF,stroke:#7E22CE,stroke-width:2px,color:#3B0764
    classDef data fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef futureGraph fill:#FCE7F3,stroke:#BE185D,stroke-width:2px,stroke-dasharray:5 5,color:#831843

    class Web,AIChat,Agent,L1 client
    class Host,Worker,Mcp,L2 process
    class Cat,S1,S2,S3,L3 data
    class CytoscapeUI,L4 futureGraph

    style Clients fill:#EFF6FF,stroke:#3B82F6,stroke-width:1.5px
    style Processes fill:#FAF5FF,stroke:#9333EA,stroke-width:1.5px
    style Server fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style Db fill:#ECFDF5,stroke:#16A34A,stroke-width:1.5px
    style Legend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

#### 🎨 Diagram Color Legend (By Concern)

| Color Swatch | Architectural Concern | Ownership & Boundary |
| :--- | :--- | :--- |
| 🟦 `#DBEAFE` / `#1D4ED8` | **Clients & Webview UI** | Presentation only; zero Node.js APIs, zero direct SQL, zero raw secrets. |
| 🟪 `#F3E8FF` / `#7E22CE` | **Host, Worker & MCP Processes** | Thin Extension Host adapter, off-thread parser worker, official MCP SDK v2 `stdio` process. |
| 🟢 `#DCFCE7` / `#15803D` | **PostgreSQL 19 Storage** | Dedicated local Unix-socket PostgreSQL 19 + `pgvector` instance (`rag_catalog` + `src_*` schemas). |
| 🩷 `#FCE7F3` / `#BE185D` *(dashed)* | **Future Graph RAG (Cytoscape.js)** | Zero-coupling visualization projection activated in Epic 8 upon confirmed demand. |

### 1.1 Architectural Invariants

| ID | Invariant |
| :--- | :--- |
| AD-1 | One database per workspace repository (`rag_<slug>_<8hex>`). One schema per source (`src_<slug>_<8hex>`). `rag_catalog` holds shared metadata, sources, modules, and link kinds. |
| AD-2 | Processes connect to PostgreSQL 19 directly over Unix domain socket (`peer` auth). Parsing never runs on the Extension Host thread. |
| AD-3 | Facts are keyed by `(source_id, rel_path, content_sha, analyzer_fingerprint)` where `analyzer_fingerprint` includes analyzer versions and `redaction_ruleset_sha`. |
| AD-4 | A snapshot is a manifest of `unit_id`s (`snapshot_units`). Symbols, chunks, defs, and links are never duplicated per snapshot. |
| AD-5 | Code links to scoped keys (`defs` / `links`), resolved at query time. Unmatched keys are recorded as gaps, never guessed. |
| AD-6 | Every traversal runs inside `REPEATABLE READ READ ONLY` with `statement_timeout`, depth/node/time budgets, confidence-first ordering, and explicit truncation reporting. |
| AD-7 | Everything persisted (`chunks`, `symbols`, `defs`, `links`) or returned to an LLM passes the redaction gate first. |
| AD-8 | Zero execution of repository code without Workspace Trust + per-source consent. Zero raw SQL from repository files. Schema and database names are generated and regex-validated. |
| AD-9 | The index is a rebuildable cache. Any source schema or RAG database can be dropped and rebuilt cleanly. |
| AD-10 | Every source outside the workspace requires per-machine approval and is strictly read-only. |
| AD-11 | Core folders (`src/interfaces/rag/**`, `src/services/rag/**`, `src/mcp/**`) contain zero `vscode` imports and obey strict Separation of Concerns. |

### 1.2 Multi-Window & MCP Concurrency
- Multiple VS Code windows and MCP `stdio` servers share the dedicated PostgreSQL 19 instance concurrently via native MVCC.
- Every sync acquires `pg_advisory_xact_lock(hashtext(schema_name))` so only one writer updates a given source at a time, publishing the snapshot atomically on commit.
- `computeImpact` runs in `REPEATABLE READ READ ONLY`, guaranteeing consistent cross-hop reads even while a background sync updates the `working` snapshot.
- Writers abort cleanly if `rag_catalog.metadata.schema_major_version` is newer than the client binary supports.

---

## 🐘 2. Dedicated Local PostgreSQL 19 Instance Management

**Platform baseline:** macOS / Linux only in V1 (`peer` authentication over Unix domain sockets). **PostgreSQL 19 with `pgvector`** is already installed on the workstation; Epic 0 validates `pg_trgm` and `vector` extensions immediately on an isolated temporary cluster.

### 2.1 Modes & `pgBinDir` Preflight Guard

| Mode | Behavior | Server Start / Stop / Restart |
| :--- | :--- | :--- |
| `dedicated` *(only mode in V1)* | Plugin initializes and manages its own PG 19 cluster under `~/.vfe-rag/pg19/data` | Full control (`Initialize`, `Start`, `Restart`, `Stop`, `Reload`, `Status`) — affects RAG data only. |

Other PostgreSQL servers on the machine are never contacted or controlled.

**PG 19 Binary Resolution Guard (MacOS Finder/Dock `PATH` Fix):**
1. Resolve `pgBinDir` from machine-scoped setting `filesExporter.rag.pgBinDir` (or auto-probe PG 19 paths first, e.g. `/opt/homebrew/opt/postgresql@19/bin`, `/usr/local/opt/postgresql@19/bin`, `/Library/PostgreSQL/19/bin`, then `PATH`).
2. Execute `<pgBinDir>/pg_config --version` and `<pgBinDir>/pg_config --sharedir` via `execFile` (argument arrays only, never shell strings).
3. Verify major version ≥ 17 (the built-in locale provider requires it; preferred 19) and verify `<sharedir>/extension/vector.control` exists before allowing `initdb`. Surface the exact resolved version and `pgvector` status in both Dashboard and Installation Tower Floor 1.

### 2.2 Lifecycle & Data Operations (Dashboard & Installation Tower Floor 1)

| Operation | Command (`execFile` arg array, no shell) | Safety Guard |
| :--- | :--- | :--- |
| **Initialize** | `initdb -D <dataDir> --auth-local=peer --auth-host=reject --encoding=UTF8 --locale-provider=builtin --builtin-locale=C.UTF-8 --locale=C` + write `postgresql.conf` (`listen_addresses = ''`, `unix_socket_directories = '<socketDir>'`, `unix_socket_permissions = 0700`) + write marker `.vfe-rag-dedicated.json` | Refuses non-empty directory without marker; verifies `pgBinDir` first. |
| **Start** | `pg_ctl -D <dataDir> -l <logFile> -w start` | Validates socket path length (< 90 chars). |
| **Stop** | `pg_ctl -D <dataDir> -m fast -w stop` | Explicit user action only — **never called by `extension.deactivate()`**. |
| **Restart** | `pg_ctl -D <dataDir> -m fast -w restart` | Drains active local sync workers cleanly before restart. |
| **Reload** | `pg_ctl -D <dataDir> reload` | Safe live config reload. |
| **Status** | `pg_ctl -D <dataDir> status` + `pg_isready -h <socketDir>` | Reports PID, PG version, `pgvector` presence, disk usage, active DB count. |
| **Test Connection** | `SELECT version(), extname FROM pg_extension` | Reports latency, PG version, `pg_trgm`, `vector`. |
| **Create / Rebuild / Remove Source** | `CREATE SCHEMA` / `DROP SCHEMA ... CASCADE` | Approval required for external sources; confirmation modal for rebuild/remove. |
| **Drop RAG Database** | `DROP DATABASE <rag_db>` | Allowed **only** if name matches `^rag_[a-z0-9_]{1,59}$` **and** `rag_catalog.sources` exists inside it; typed confirmation required. |

There is no "Destroy instance" operation: the repository guardrail forbids deleting folders outside the workspace. To retire an instance, the Dashboard stops it and shows the data directory for the user to delete.

### 2.3 Dedicated Defaults & Naming
- **Data directory:** `~/.vfe-rag/pg19/data` (machine-scoped configurable via Folder Browse in Dashboard / Installation Tower).
- **Unix socket directory:** `~/.vfe-rag/s` (short path — PostgreSQL enforces `UNIX_PATH_MAX` ~104 bytes on macOS `[TESTED]`, permissions `0700`).
- **Authentication:** Local Unix socket `peer` auth (zero TCP ports, zero passwords, zero VS Code SecretStorage dependency for the MCP `stdio` server).
- **Database name:** `rag_<slug>_<8hex>` (derived from normalized workspace repo identity; regex `^rag_[a-z0-9_]{1,59}$`, max 63 chars).
- **Schema name:** `src_<slug>_<8hex>` (derived from canonical realpath source identity; regex `^src_[a-z0-9_]{1,59}$`, max 63 chars).

---

## 📂 3. Sources, External Repositories & Monorepos

A **source** is one indexed directory with its own PostgreSQL schema inside the workspace's RAG database.

- The workspace repository (and each folder in a multi-root workspace) is registered automatically as `kind = 'workspace'`.
- Additional repositories/folders outside the workspace (e.g. `../backend`, `../shared-lib`) can be added from the RAG tab or proposed via `.vscode/files-exporter.rag.json`.
- **Approval Gate (AD-10):** A repository config file never activates an external path automatically; every external path requires one-time per-machine approval and is strictly read-only.
- **Path Hygiene:** Resolve symlinks (`fs.realpathSync`). Refuse `/`, `$HOME`, and nested/overlapping sources. Each source applies its own `.gitignore`/`.ragignore` and tracks its own Git branch/commit (hash sync if non-Git).

### 3.1 Monorepo Modules & Scoped Keys
Modules inside a monorepo source are detected from `pom.xml`, `settings.gradle`, `package.json` workspaces, `pnpm-workspace.yaml`, `tsconfig.json` project references, and `pyproject.toml`.

| Key Kind | Scope | Canonical Key Format |
| :--- | :--- | :--- |
| Java type / method | Global | `java:com.acme.Order#find(String)` and arity fallback `java:com.acme.Order#find/1` |
| Published package import | Global | `ts:@acme/shared#formatPrice` |
| Relative file import | Source | `ts:<source>/<path>#name` |
| Configuration key | Module + Root Fallback | `config:<source>/<module>:server.port` *(plus root fallback `config:<source>/:server.port` for workspace-root `.env`, `values.yaml`, Terraform)* |
| Database table | Datasource | `table:<datasource>:orders` *(default datasource = source)* |
| HTTP endpoint | Service + Wildcard | `http:<service>:GET /orders` and `http:*:GET /orders` |
| Event topic | Global | `topic:orders` |

**Root configuration rule `[DESIGN]`:** a definition takes the scope of the file it is in: `config:<source>/<module>:k` for a module file, `config:<source>/:k` for a root file. Code in a module links to **both** keys, the root one at confidence `1`. A root change therefore reaches every module's readers, and a module change reaches only that module.

**HTTP Key Rule `[TESTED]`:** Only a contract file (OpenAPI, protobuf, AsyncAPI) emits a `def` for `http:<service>:...`. A server handler emits `EXPOSES` (`role = 'provides'`) to both `http:<service>:...` and `http:*:...` and **defines neither**—preventing a handler edit in Service A from flagging handlers in Service B. A client with unknown target service consumes `http:*:...` at confidence `1`.

---

## 🔍 4. Polyglot Code Coverage (Java, TS, TSX, JS, Python, Config, Docs)

| Tier | Java | TS / TSX | JavaScript | Python | Config / IaC / Docs | Execution Cadence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T0 Inventory** | path, module, language, SHA-256, size, mtime | all | all | all | JSON, YAML, XML, TOML, SQL, MD, `.mmd`, K8s, TF | Every sync |
| **T1 Syntax** *(mandatory)* | `tree-sitter-java` | `tree-sitter-typescript` (`.ts`, `.tsx`) | `tree-sitter-javascript` | `tree-sitter-python` | Structured parsers + Mermaid/MD AST | Per changed file |
| **T2 Resolved** *(opt-in)* | `scip-java` *(Workspace Trust + per-source consent)* | `scip-typescript` *(private staging copy)* | `scip-typescript` | `scip-python` *(paired with T1 scopes)* | OpenAPI / AsyncAPI / Protobuf | Whole source, on demand |
| **T3 Protocol & Framework** | Spring (`@GetMapping`, `@KafkaListener`, `KafkaTemplate`, `@Value`, `@FeignClient`, JPA) | React JSX, `fetch`/`axios`, Express, Nest, Next | `require`, `module.exports`, Express | FastAPI, Flask, Django, Celery, Kafka, SQLAlchemy | Cross-source contract & config linkers | Per changed file |
| **T4 Test Evidence** | JaCoCo XML | LCOV | LCOV | `coverage.py` JSON | Existing test reports | Imported on demand |

- **Anchor Rule:** Symbols are unique on `(kind, name, name_line, name_col)`. Tree-sitter and SCIP agree on the name position `[TESTED]`; `name` separates generated members, such as a Lombok getter and setter, that share one field position.
- **Confidence Scale:** `5` contract schema · `4` SCIP resolved · `3` language server · `2` syntax unique · `1` external tool or wildcard · `0` LLM inferred.
- **Staging & Failure Honesty:** T2 runs on a private staging copy outside the source directory and redacts all outputs before persistence. A failed analyzer records `parse_status = 'error'` / coverage gap—never synthetic fallback data.

---

## 🗄️ 5. PostgreSQL 19 Schema & Impact Engine

### 5.1 Catalog DDL (`catalog.sql` — once per workspace database)

```sql
-- catalog.sql (PostgreSQL 19 + pg_trgm + pgvector)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS rag_catalog;

CREATE TABLE IF NOT EXISTS rag_catalog.metadata (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO rag_catalog.metadata (key, value) VALUES
    ('schema_major_version', '1'),
    ('redaction_ruleset_sha', '')
ON CONFLICT (key) DO NOTHING;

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

-- consumes: symbol depends on key
-- provides: behavior change in symbol changes what consumers of key see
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

### 5.2 Source Template DDL (`source.sql` — once per source schema)

Executed with `SET LOCAL search_path = <source_schema>, public`.

```sql
-- source.sql (v5.1: ordered multi-chunks, named symbol anchor, live T2 runs, RESTRICT GC safety)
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

-- symbol_id = sha256(unit_id, kind, name, name_line, name_col): unique across sources, safe for Lombok members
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
    search_tokens   TEXT NOT NULL DEFAULT '',
    search_tsv      TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('simple', name), 'A') ||
                        setweight(to_tsvector('simple', qualified_name), 'B') ||
                        setweight(to_tsvector('english', search_tokens), 'C')
                    ) STORED,
    UNIQUE (unit_id, kind, name, name_line, name_col)
);
CREATE INDEX IF NOT EXISTS symbols_tsv   ON symbols USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS symbols_qname ON symbols USING GIN (qualified_name public.gin_trgm_ops);

-- Deterministic multi-chunk mapping for symbols/files > 32,000 chars (prevents CHECK failures)
CREATE TABLE IF NOT EXISTS symbol_chunks (
    symbol_id    TEXT NOT NULL REFERENCES symbols ON DELETE CASCADE,
    chunk_index  INT  NOT NULL CHECK (chunk_index >= 0),
    chunk_sha    TEXT NOT NULL REFERENCES chunks ON DELETE RESTRICT,
    PRIMARY KEY (symbol_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS symbol_chunks_sha ON symbol_chunks (chunk_sha);

CREATE TABLE IF NOT EXISTS defs (
    symbol_id  TEXT NOT NULL REFERENCES symbols ON DELETE CASCADE,
    key        TEXT NOT NULL,
    PRIMARY KEY (symbol_id, key)
);
CREATE INDEX IF NOT EXISTS defs_key ON defs (key);

-- Whole-project (T2) runs; links with run_id NULL are incremental per-file facts
CREATE TABLE IF NOT EXISTS analysis_runs (
    run_id        TEXT PRIMARY KEY,
    analyzer      TEXT NOT NULL,
    version       TEXT NOT NULL,
    manifest_sha  TEXT NOT NULL CHECK (manifest_sha <> ''),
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
CREATE INDEX IF NOT EXISTS links_run ON links (run_id) WHERE run_id IS NOT NULL;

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

-- T2 runs bound to each snapshot. Bind a run in the same transaction that inserts it.
CREATE TABLE IF NOT EXISTS snapshot_active_runs (
    snapshot_id  TEXT NOT NULL REFERENCES snapshots ON DELETE CASCADE,
    analyzer     TEXT NOT NULL,
    run_id       TEXT NOT NULL REFERENCES analysis_runs ON DELETE CASCADE,
    PRIMARY KEY (snapshot_id, analyzer)
);

-- A bound run counts only while its manifest still matches the snapshot
CREATE OR REPLACE VIEW live_runs AS
SELECT a.snapshot_id, a.run_id
FROM snapshot_active_runs a
JOIN snapshots s ON s.snapshot_id = a.snapshot_id
JOIN analysis_runs r ON r.run_id = a.run_id
WHERE r.manifest_sha = s.manifest_sha;

-- ON DELETE RESTRICT prevents retention GC from deleting units referenced by an active snapshot
CREATE TABLE IF NOT EXISTS snapshot_units (
    snapshot_id  TEXT   NOT NULL REFERENCES snapshots ON DELETE CASCADE,
    rel_path     TEXT   NOT NULL,
    unit_id      TEXT   NOT NULL,
    mtime_ms     BIGINT NOT NULL,
    size_bytes   BIGINT NOT NULL,
    PRIMARY KEY (snapshot_id, rel_path),
    FOREIGN KEY (unit_id, rel_path) REFERENCES units (unit_id, rel_path) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS snapshot_units_unit ON snapshot_units (unit_id);
```

**Epic 6 Vector Extension Migration:** Because `vector` is already enabled in `catalog.sql` on PG 19, Epic 6 adds `chunk_embeddings(chunk_sha, model_id, dimensions, embedding halfvec)` with one partial HNSW index per `(model_id, dimensions)` (models ≤ 4,000 dims) and `chunk_summaries(chunk_sha, llm_model, prompt_version, summary, structured_context JSONB)`.

**Retention GC** runs in one transaction under the source's advisory lock, with `search_path` set to the source schema:

```sql
-- gc.sql
DELETE FROM snapshots WHERE snapshot_id IN (
    SELECT snapshot_id FROM (
        SELECT snapshot_id, row_number() OVER (PARTITION BY branch_name ORDER BY created_at DESC, snapshot_id) AS age
        FROM snapshots WHERE kind = 'commit'
    ) ranked WHERE age > 5
);
DELETE FROM units u WHERE NOT EXISTS (SELECT 1 FROM snapshot_units su WHERE su.unit_id = u.unit_id);
DELETE FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM symbol_chunks sc WHERE sc.chunk_sha = c.chunk_sha);
DELETE FROM analysis_runs r WHERE NOT EXISTS (SELECT 1 FROM snapshot_active_runs a WHERE a.run_id = r.run_id);
```

Because any source change alters the manifest, every edit makes that source's T2 results stale until the next run. Impact analysis then falls back to the syntax links, and `rag_check_freshness` must report it.

### 5.3 Hardened Cross-Source Impact Engine (`impact.ts`)

Only live T2 runs count, results are confidence-first, all hops read one `REPEATABLE READ` snapshot, and a timeout returns partial results. Complies with `max-params <= 3` and `max-lines-per-function <= 45`:

```ts
// src/services/rag/impact/impact.ts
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

export type QueryFn = (sql: string, params: readonly unknown[]) => Promise<{ readonly rows: ImpactStepRow[] }>;

export interface ImpactTransactionRunner {
  withRepeatableReadTransaction<TResult>(
    timeoutMs: number,
    work: (query: QueryFn) => Promise<TResult>
  ): Promise<TResult>;
}

const SCHEMA_NAME_PATTERN = /^src_[a-z0-9_]{1,59}$/;
/** SQLSTATE of a cancelled statement, including `statement_timeout`. */
const QUERY_CANCELED = '57014';

/** Validates generated schema names and builds the multi-schema impact SQL step. */
export function buildImpactStepSql(schemas: readonly string[]): string {
  const invalid = schemas.find((schema) => !SCHEMA_NAME_PATTERN.test(schema));
  if (schemas.length === 0 || invalid !== undefined) {
    throw new Error(`Invalid source schema: ${invalid ?? '(none)'}`);
  }
  // Per-file links always count; T2 links only while their run is live for a selected snapshot
  const isLive = (s: string): string =>
    `(l.run_id IS NULL OR l.run_id IN (SELECT run_id FROM ${s}.live_runs WHERE snapshot_id = ANY($4::text[])))`;
  const dirtyKeys = schemas.map((s) => `
    SELECT d.symbol_id AS via, d.key, $3::boolean AS all_roles
    FROM ${s}.defs d WHERE d.symbol_id = ANY($1::text[])
    UNION ALL
    SELECT l.symbol_id, l.key, FALSE
    FROM ${s}.links l JOIN rag_catalog.link_kinds k ON k.kind = l.kind
    WHERE l.symbol_id = ANY($1::text[]) AND k.role = 'provides' AND ${isLive(s)}`);
  const rawHits = schemas.map((s) => `
    SELECT l.symbol_id, '${s}' AS schema_name, keys.via AS via_symbol_id, keys.key AS via_key, l.kind, l.confidence
    FROM keys
    JOIN ${s}.links l ON l.key = keys.key
    JOIN rag_catalog.link_kinds k ON k.kind = l.kind
    JOIN ${s}.symbols sym ON sym.symbol_id = l.symbol_id
    JOIN ${s}.snapshot_units su ON su.unit_id = sym.unit_id AND su.snapshot_id = ANY($4::text[])
    WHERE (keys.all_roles OR k.role = 'consumes')
      AND ${isLive(s)}
      AND NOT (l.symbol_id = ANY($5::text[]))`);
  return `WITH keys AS (${dirtyKeys.join(' UNION ALL ')}
    UNION ALL SELECT NULL, seed_key, TRUE FROM unnest($2::text[]) AS seed_key),
  raw_hits AS (${rawHits.join(' UNION ALL ')}),
  best_per_symbol AS (
    SELECT DISTINCT ON (symbol_id) * FROM raw_hits ORDER BY symbol_id, confidence DESC
  )
  SELECT * FROM best_per_symbol ORDER BY confidence DESC, symbol_id ASC LIMIT $6`;
}

/** Runs bounded breadth-first impact inside a single REPEATABLE READ READ ONLY transaction. */
export async function computeImpact(
  runner: ImpactTransactionRunner,
  stepSql: string,
  request: ImpactRequest
): Promise<ImpactResult> {
  return runner.withRepeatableReadTransaction(request.timeBudgetMs, async (query) => {
    const confidence = new Map<string, number>(request.seedSymbolIds.map((id) => [id, 5]));
    const hits: ImpactHit[] = [];
    const deadline = Date.now() + request.timeBudgetMs;
    let frontier = [...request.seedSymbolIds];
    let seedKeys = [...request.seedKeys];

    for (let depth = 1; frontier.length > 0 || seedKeys.length > 0; depth++) {
      if (Date.now() > deadline) return { hits, truncatedBy: 'time' };
      const room = request.maxNodes - hits.length;
      const limitReason = findLimit(request, depth, hits.length);
      const rows = await runStep(query, stepSql, [
        frontier, seedKeys, depth === 1, request.snapshotIds,
        [...confidence.keys()], limitReason ? 1 : room + 1,
      ]);
      if (rows === null) return { hits, truncatedBy: limitReason ?? 'time' };
      if (limitReason) return { hits, truncatedBy: rows.length > 0 ? limitReason : null };
      appendStepHits({ rows: rows.slice(0, room), depth, confidence, hits });
      if (rows.length > room) return { hits, truncatedBy: 'nodes' };
      frontier = rows.map((row) => row.symbol_id);
      seedKeys = [];
    }
    return { hits, truncatedBy: null };
  });
}

function findLimit(request: ImpactRequest, depth: number, found: number): 'depth' | 'nodes' | null {
  if (depth > request.maxDepth) return 'depth';
  return found >= request.maxNodes ? 'nodes' : null;
}

/** Returns null when the server cancelled the statement; the transaction is then unusable. */
async function runStep(
  query: QueryFn,
  sql: string,
  params: readonly unknown[]
): Promise<readonly ImpactStepRow[] | null> {
  try {
    return (await query(sql, params)).rows;
  } catch (error) {
    if ((error as { readonly code?: string }).code === QUERY_CANCELED) return null;
    throw error;
  }
}

function appendStepHits(args: {
  readonly rows: readonly ImpactStepRow[];
  readonly depth: number;
  readonly confidence: Map<string, number>;
  readonly hits: ImpactHit[];
}): void {
  for (const row of args.rows) {
    const inherited = row.via_symbol_id === null ? 5 : args.confidence.get(row.via_symbol_id) ?? 5;
    const pathConfidence = Math.min(inherited, row.confidence);
    args.confidence.set(row.symbol_id, pathConfidence);
    args.hits.push({
      symbolId: row.symbol_id, schemaName: row.schema_name, viaSymbolId: row.via_symbol_id,
      viaKey: row.via_key, kind: row.kind, depth: args.depth, pathConfidence,
    });
  }
}
```

> **Transaction Runner Requirement:** `withRepeatableReadTransaction` executes `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` followed by `SELECT set_config('statement_timeout', $1, true)` (parameterized, transaction-local) and `COMMIT` / `ROLLBACK` on exit. The budget must be above 0, since 0 disables the timeout. After a cancelled statement, `COMMIT` rolls back without error. The timeout applies to each statement, so a traversal can run for up to about twice the budget.

---

## 🔌 6. MCP Tools (`@modelcontextprotocol/server` v2)

Official TypeScript SDK v2 (`stdio` transport). Compatibility tested against `2026-07-28` and `2025-11-25` MCP clients.

| Tool | Purpose | Epic |
| :--- | :--- | :---: |
| `rag_list_sources` | Approved sources, monorepo modules, sync status | 1 |
| `rag_check_freshness` | Commit drift, tier per language, stale T2 runs, unmatched keys, `redaction_ruleset_sha` drift | 1 |
| `rag_search` | Lexical `tsvector` + trigram + graph centrality (plus `pgvector` hybrid in Epic 6) | 1 |
| `rag_get_code_snippet` | Reassembled redacted `symbol_chunks` with `source:path:start-end` citations | 1 |
| `rag_blast_radius` | Cross-source impact via `computeImpact` with truncation metadata | 3 |
| `rag_trace_call_path` | Bounded shortest causal path across sources | 3 |
| `rag_affected_tests` | Static `TESTS` links combined with imported T4 coverage evidence | 3 |
| `rag_query_arch_rules` | Declarative JQAssistant-parity fitness rules (zero raw repo SQL) | 4 |
| `rag_trigger_sync` | Opt-in incremental write (`allowWriteTriggers: false` by default) | 4 |

- `sources` and `module` are optional filters (default: all approved sources).
- Every response includes a freshness envelope checked for cited files plus `redaction_ruleset_sha` status.
- All returned repository text is stripped of zero-width Unicode smuggling and wrapped in a randomized per-response boundary nonce (`<rag_untrusted_source nonce="...">...</rag_untrusted_source>`).
- The MCP server reads a secret-free connection profile (`socketDir`, `databaseName`) from extension global storage and opens read-only sessions unless writes are explicitly enabled. It can never manage the PostgreSQL instance, approve external sources, or drop schemas/databases.
- Registered in VS Code via `registerMcpServerDefinitionProvider` `[VERIFY]`; external agent configs (`.mcp.json`, Claude Code, Cursor) are previewed via `AiChatYamlDiffService` before writing.

---

## 💬 7. AI Chat: Find Needed Files & Subgraph Injection

1. **Epic 1 (Deterministic, Zero LLM):** Lexical search + 1-hop expansion from prompt keywords; proposes ranked files with reasons and source labels.
2. **Epic 5 (Local Loopback LLM Retriever):** A loopback Ollama/OpenAI-compatible model drives the read-only MCP tools (max 5 turns, 25 files, 25 s post-load) with Step 1 as automatic fallback.

- Update [reference-injection.service.ts](../../src/services/ai-chat/providers/reference-injection.service.ts) so entries with `source: 'rag-mcp'` attach **redacted chunks** from `chunks` instead of reading raw disk files `[CODE]`.
- Add `'rag-mcp'` to `AiChatExternalFileRef['source']` in [ai-chat.interface.ts](../../src/interfaces/ai-chat.interface.ts).
- Enforce loopback-only target validation (`127.0.0.1` / `localhost` / `::1`, no redirects) when resolving `aiChat.targetsConfigPath` for the local retriever.
- Implement **model-scoped Ollama unload** (`POST /api/generate { model, keep_alive: 0 }`) so RAG unloads only models it loaded—never evicting active AI Chat models (`OllamaProvider.disconnect()` currently unloads all models `[CODE]`).

---

## 🛡️ 8. Security & Enterprise Coding Standards

### 8.1 Security Controls

Score is likelihood times impact: P0 16–25, P1 9–15, P2 4–8. Owners and due dates are assigned in the formal threat model (Epic 0). The redacted index is stored unencrypted, so it relies on disk encryption.

| Threat | L × I | Priority | Control | Verification |
| :--- | :---: | :---: | :--- | :--- |
| Secret leaks via snippet, attachment, or log | 4×5=20 | **P0** | Parse original in memory; replace secrets with `[REDACTED:<rule_id>]` preserving line numbers; redact names/signatures/keys; never store config values; fail closed; track `redaction_ruleset_sha` in `rag_catalog.metadata`. | Seeded-secret corpus on every exit |
| Hostile build runs during T2 (`scip-java`) | 4×5=20 | **P0** | Requires VS Code `workspace.isTrusted` + separate consent per external source; staging copy only. | Untrusted workspace test |
| Repo file adds private external folders | 3×5=15 | **P1** | Per-machine approval required; refuse `/`, `$HOME`, and nested paths. | Hostile `.vscode/files-exporter.rag.json` test |
| Workspace settings hijack `pgBinDir` / data path / retriever URL | 3×5=15 | **P1** | Declare `"scope": "machine"` + `capabilities.untrustedWorkspaces.restrictedConfigurations`; loopback-only check on local retriever. | Settings scope test |
| Repo rule file injects SQL | 3×4=12 | **P1** | Declarative YAML DSL compiled to parameterized queries under read-only transaction + `statement_timeout`. | Hostile rule fuzz test |
| Prompt injection via repo comments | 4×3=12 | **P1** | Read-only default MCP tools, Unicode smuggling strip, per-response nonce quarantine wrapper, human review before AI Chat attach. | Prompt-injection fixture test |
| `DROP DATABASE` removes the wrong database | 2×4=8 | **P2** | Dedicated instance only; requires `^rag_` name + `rag_catalog` check + typed confirmation; `deactivate()` never stops PG. | Lifecycle unit & negative tests |
| Local account accesses PostgreSQL | 2×4=8 | **P2** | Unix socket only (`listen_addresses = ''`), `unix_socket_permissions = 0700`, `peer` authentication, `trust` and TCP rejected. | Socket permission and `pg_hba.conf` check |

### 8.2 Enterprise Coding Standards & Flat `eslint.config.mjs` Gates
- Add `eslint`, `typescript-eslint`, `npm run lint`, and a TypeScript `*.spec.ts` runner integrated into `npm test` (`parserOptions.projectService: true`).
- **Hard Errors in Core Folders (`src/interfaces/rag/**`, `src/services/rag/**`, `src/mcp/**`):**
  - `no-restricted-imports`: forbidding `vscode`.
  - `complexity <= 10`, `max-depth <= 3`, `max-params <= 3`, `max-classes-per-file <= 1`.
  - `@typescript-eslint/no-explicit-any`, `@typescript-eslint/no-floating-promises`, explicit return types & member accessibility.
- **Ratchet Warnings:** `max-lines <= 300`, `max-lines-per-function <= 45` (skipping blank lines and comments) to enforce dedicated single-responsibility files and self-describing methods without artificial fragmentation.
- **Strict File Taxonomy:** `*.interface.ts`, `*.constants.ts`, `*.util.ts` (pure, zero I/O), `*.controller.ts`, `*.repository.ts`, `*.analyzer.ts`, `*.service.ts`, `*.handler.ts`, `*.component.js`, `*.spec.ts`.

---

## 📦 9. Packaging & Verified Toolchain

- **PostgreSQL client:** `pg` (pure JS, bundled by webpack; mark `pg-native` external `[VERIFY]`).
- **Tree-sitter WASM + 5 official grammars:** 4.3 MB uncompressed `[TESTED]` — **ship directly inside the VSIX** (no runtime download).
- **Webpack entrypoints:** `dist/extension.js`, `dist/rag-parser-worker.js`, `dist/rag-mcp-stdio.js`.
- **Verified Workstation Toolchain:** VS Code `1.151.1` (`engines.vscode: ^1.150.0`; align `@types/vscode` `[CODE]`) · Node `24.18.0` · npm `11.16.0` · Volta `2.0.2` · JDK Temurin `25.0.1 LTS` · Maven `3.9.11` · **PostgreSQL 19 + `pgvector`** (dedicated RAG target). PostgreSQL 19 is not on `PATH`, hence the explicit `pgBinDir`.
- **Technology Radar Alignment:** TypeScript, JavaScript, Python (ADOPT); Java, NodeJS, MCP (ADOPT with exceptions); Neo4j, Docker Desktop, Oracle Java SE (FORBIDDEN — zero dependency on any of them). Managed PostgreSQL is ADOPT, but a local instance has no entry. **Not found on the radar:** `pgvector`, Tree-sitter, Cytoscape, Ollama. **Not checked:** SCIP indexers.

**Build or reuse:** `graphify` and `codebase-memory-mcp` already extract code graphs. Build only what they lack: the redaction boundary, contract-aware impact across sources, and export and AI Chat integration. Sign this decision in Epic 0.

**Decision (sguisse, 2026-12-30):** approved. T2 creates a staging copy outside the workspace and may delete only that: a folder the plugin created under its global storage, holding its marker file, checked by real path.

---

## 🚀 10. Roadmap

| Epic | Scope | Exit Gate |
| :--- | :--- | :--- |
| **0 Prove** | ESLint flat config + `npm run lint` + `*.spec.ts` runner; `PgCtlServerController` (with PG 19 `pgBinDir` & `vector.control` preflight); `catalog.sql`, `source.sql`, `gc.sql`, `impact.ts`; DB & source provisioning; Golden Corpus v0 (2 sources + 1 monorepo); threat model in `_specs/`; build-or-reuse sign-off | Temporary PG 19 Unix-socket cluster passes `initdb`/`start`/`restart`/`stop`, `CREATE EXTENSION vector`, live T2 run filtering, time-budget partial results, confidence-first truncation, `REPEATABLE READ` isolation, accented-text search, multi-chunk > 32 KB storage, Lombok collision safety, retention GC, cross-source & monorepo impact in `npm test`. |
| **1 First Value** | T0 + T1 (TS, TSX, JS); workspace + approved external sources; redaction gate + `redaction_ruleset_sha` tracking; incremental sync; MCP `rag_list_sources`, `rag_check_freshness`, `rag_search`, `rag_get_code_snippet`; Command Palette instance controls; AI Chat Step 1 | Seeded secrets never appear at any exit; agent gets redacted, freshness-verified answers across two sources. |
| **2 Languages** | T1 Java & Python; monorepo module detection; opt-in T2 SCIP (`scip-typescript`, `scip-python`, `scip-java` with per-source consent); `snapshot_active_runs` binding | Golden Corpus precision/recall floors met for all 5 languages; zero duplicate symbols after T2 merge. |
| **3 Impact** | T3 framework & contract extractors (Spring, Express/FastAPI, OpenAPI, Kafka, module+root Config, SQL, Mermaid `.mmd`); `rag_blast_radius`, `rag_trace_call_path`, `rag_affected_tests`; T4 coverage import | Front, back, shared-library, and monorepo root-config scenarios pass end to end from real source (< 500 ms p95 at depth 4). |
| **4 Hardening** | Git rename handling, safe `ON DELETE RESTRICT` retention GC, declarative `.rag/arch-rules.yaml` DSL (`rag_query_arch_rules`), opt-in `rag_trigger_sync`, full security test suite | All §8 threat controls pass automated negative & fuzz tests. |
| **5 Control Plane** | RAG Main Tab (**Dashboard & Dedicated DB Lifecycle Controls** + **Installation Tower** + **Split-Pane Query Console**); Status Bar; AI Chat Step 2 (loopback LLM retriever + model-scoped Ollama unload) | Extension Development Host validates Start/Restart/Stop/Data-Dir/Sources, theme parity (`Calm`/`Pastel`/`Classic`), and zero Host event-loop blocking. |
| **6 Semantics** | `pgvector` (`halfvec` per-model partial HNSW indexes), local embeddings, hybrid RRF ranking, bottom-up Ollama summaries, retrieval eval harness | Hybrid search measurably beats lexical + graph alone on the golden evaluation set. |
| **7 Parked** | Shared team PostgreSQL with RLS & CI baselines | Only if enterprise demand is formally requested. |
| **8 Future Graph Canvas** | Interactive **Cytoscape.js** Graph RAG canvas (bundled offline, zero CDN, concern color legend, ≤ 250-node cap, click-to-expand, lasso-to-AI-Chat) | Activated upon confirmed user demand. |

**Latency Targets `[DESIGN]`:** Search p95 < 400 ms · Depth-4 impact p95 < 500 ms · Incremental T1 sync (50 files) < 8 s · Extension Host event-loop block = 0 ms.

### ✅ Implementation status (frozen 2026-12-30)

`npm test` passes (302 Python tests, 49 TypeScript specs, several on a temporary PostgreSQL 19 cluster) and `npm run lint` reports no errors.

| Epic | Status | Exit gate and open points |
| :--- | :--- | :--- |
| **0 Prove** | ✅ Done, committed (`539de01`, `598ee57`, `4f4f53c`) | Met by automated specs on a temporary cluster. |
| **1 First Value** | ✅ Done, committed (`4f4f53c`) | Seeded-secret and two-source tests pass. |
| **2 Languages** | 🟡 Partial, committed (`a879ee6`) | Java, Python and monorepo modules done. **T2 SCIP** (after the freeze, 2026-12-30): run on a staging copy after consent; `scip-typescript` and `scip-python` verified, `scip-java` not run (not installed). The precision/recall floors are not defined; the Golden Corpus is checked for exact matches instead. |
| **3 Impact** | ✅ Done, committed (`9d75c8d`) | Front, back, shared-library and root-config scenarios pass. Depth-4 impact p95 is 7 ms (300 symbols of this repository, measured by the evaluation harness). Markdown and Mermaid file links added after the freeze. |
| **4 Hardening** | ✅ Done, committed (`b375348`) | Negative and fuzz tests pass. Rename detection matches exact content only. |
| **5 Control Plane** | 🟡 Implemented, committed (`0a002f1`) | RAG tab, Status Bar and local retriever done. Checked against the built extension with a stubbed `vscode` API in a browser: Initialize, Start, Stop, Restart, Sources, Query Console, three themes. **Open:** check in a real Extension Development Host, including the Data-Dir folder picker. |
| **6 Semantics** | 🟡 Hybrid search done, committed (`1562824`) | `halfvec` embeddings with a partial HNSW index per model, reciprocal rank fusion, evaluation harness. Off until `embeddingModel` is set. Gate met on ranking only (see below). **Summaries:** optional, off by default (`filesExporter.rag.summaries` or the RAG tab checkbox). Kept by owner decision; no significant ranking gain measured. |
| **7 Parked** | ⬜ Parked | |
| **8 Graph Canvas** | ⬜ Not started | Waits for confirmed demand. |

**Retrieval evaluation (Epic 6 gate):** `dev-tools/rag/eval-retrieval.ts` indexes this repository at `0a002f1` and asks 167 commit subjects; the expected answer is the source files each commit changed. With `nomic-embed-text`:

| Ranker | recall@5 | recall@10 | MRR |
| :--- | ---: | ---: | ---: |
| Lexical + graph (+ RAG before Epic 6) | 0.334 | 0.433 | 0.373 |
| Hybrid search | 0.363 | 0.460 | 0.441 |
| Hybrid + graph (+ RAG with a model) | 0.369 | 0.464 | 0.435 |

The MRR gain (+0.057 to +0.070 over three runs) has a 95 % interval above zero: the right file ranks higher. **The recall gains are not significant.** Embedding the 345 files took about 75 s on the first sync. Tried and dropped: prefixing each embedded chunk with its file path (recall@10 +0.017, MRR −0.013, neither significant).

**Latency targets (same harness, this repository):**

| Target | Plan | Measured |
| :--- | :--- | :--- |
| Search p95 | < 400 ms | under 250 ms |
| Depth-4 impact p95 | < 500 ms | 7 ms (no query stopped by the time budget) |
| Incremental sync, 50 files | < 8 s | 4.3–4.9 s with embeddings |
| Extension Host block | 0 ms | at most 3.5 ms, measured outside VS Code |

**Deviations from this plan:**
* §7 step 2: the local model calls the same read-only query functions in process, not through the MCP server. Its picks are put ahead of the step 1 results and never replace them, because a 14B model stopped at 2 files where the search found 9.
* `.env` files are never read, including their key names.
* Updated after the freeze (2026-12-30): **RAG: Drop Database** now implements §2.2, with T7's typed confirmation.
* Updated after the freeze (2026-12-30), owner decision: the instance also listens on `127.0.0.1` with a `scram-sha-256` password, for database tools. This replaces "zero TCP ports, zero passwords" (§0.1, §2.3); the plugin and MCP server still use the Unix socket.
* Updated after the freeze (2026-12-30): a sync runs in its own detached process, not a worker thread, so that it can be stopped and outlives VS Code.
* Epic 2: no precision or recall floors are defined; the Golden Corpus checks exact matches.
* Epic 3 (after the freeze): only real file links tie a Markdown or Mermaid file to code (rule of 2026-12-30). Terraform and Kubernetes variable names are linked to their readers.
* Updated after the freeze (2026-12-30), owner decision (S2): Ollama summaries are kept as an option, off by default (the **Summaries** checkbox).

Open work after this freeze is tracked in [rag-remaining-tasks.md](./rag-remaining-tasks.md), not in this plan.

---

## 🏁 11. Epic 0 Kickoff Prompt

```text
<context>
Repository: vscode-files-exporter (macOS/Linux V1, flat eslint.config.mjs, webpack.config.js, PostgreSQL 19 + pgvector installed).
Plan: docs/plans/rag-integration-master-plan-v5.1.md (BMAD-RAG-PG-008 — Sections 1, 2, 3, 5, 8, 10).

MANDATORY INVARIANTS:
- Dedicated local PostgreSQL 19 over Unix Domain Socket (`listen_addresses = ''`, `peer` auth, `unix_socket_permissions = 0700`). No Windows code, no Docker, no Homebrew start/stop controller.
- Zero `vscode` imports inside `src/interfaces/rag/**`, `src/services/rag/**`, and `src/mcp/**`.
- Respect flat `eslint.config.mjs` gates (`complexity <= 10`, `max-depth <= 3`, `max-params <= 3`, `max-classes-per-file <= 1`, `no-explicit-any`, `no-floating-promises`).
- Never substitute invented/synthetic data for a failed query or tool; report any plan defect directly.
</context>

<expected>
Implement Epic 0 only:
1. Add `eslint`, `typescript-eslint`, `npm run lint` (flat `eslint.config.mjs` with Section 8.2 rules), and a `*.spec.ts` runner integrated into `npm test`.
2. Add `catalog.sql`, `source.sql`, `gc.sql`, and `impact.ts` exactly matching Section 5.
3. Add `IRagServerController` + `PgCtlServerController` (Section 2):
   - Explicit PG 19 `pgBinDir` auto-detection & `pg_config --version` / `vector.control` verification.
   - `initialize` (with the exact Section 2.2 flags), `start`, `stop`, `restart`, `reload`, `status` using `execFile` argument arrays only. No operation deletes a folder.
   - Database (`rag_<slug>_<8hex>`) and source schema (`src_<slug>_<8hex>`) provisioning with regex validation.
4. Tests MUST create an isolated temporary PG 19 cluster via `initdb` in a short temp directory (e.g. `/tmp/vfe-t-<rand>`) using Unix socket only (`listen_addresses = ''`, zero TCP ports) and stop + clean it up in `afterAll`. Never touch any server not started by the test.
5. Verify in automated `*.spec.ts` tests:
   - `initialize`/`start`/`restart`/`stop` lifecycle, `CREATE EXTENSION vector` on PG 19, only `reject` host rules in `pg_hba.conf`, and lowercase/trigram search of accented text.
   - Cross-source impact (front, back, shared lib), HTTP `EXPOSES` isolation, monorepo module + root config keys.
   - Live T2 runs only (unbound and stale runs excluded), partial result with `truncatedBy: 'time'`, confidence-first truncation under `maxNodes`, `REPEATABLE READ` consistency, `pg_advisory_xact_lock`.
   - Multi-chunk symbol storage (> 32 KB), Lombok getter/setter at one position, retention GC (including superseded runs), and clean source schema removal.
</expected>

<output>
If `package.json`, `eslint.config.mjs`, or `webpack.config.js` are needed first, list their exact relative paths (one per line). Otherwise, provide a clean unified git diff patch and a Conventional Commit message (`feat(rag): implement Epic 0 PG 19 dedicated controller, v5 schema, impact engine, and lint/test harness`).
</output>
