# 🧠 Enterprise Evolutive RAG Integration Plan — `vscode-file-exporter`

- **Document ID:** `BMAD-RAG-PG-002`
- **Status:** Architecture Spine, Engineering Governance & Implementation Manifest (Ready for Epic 1)
- **Target Extension:** `vscode-file-exporter` (Three-Tier Webview → VS Code TS Host → Worker/MCP Architecture)
- **Database Core:** PostgreSQL Unified Multi-Model (`PGlite` Embedded Local ↔ Docker PG ↔ Enterprise Managed PG)
- **Compliance Constraints:** Zero Neo4j, Zero Mandatory Cloud Egress, Tool-Agnostic Canonical Schema, Strict Enterprise SoC & Quantitative Code Quality Gates

---

## 📋 0. Executive Summary

This plan defines the enterprise architecture, technical contracts, engineering standards, and LLM-ready implementation roadmap for integrating an evolutive, Neo4j-free Retrieval-Augmented Generation (RAG) platform into the `vscode-file-exporter` extension. Built on a tool-agnostic canonical PostgreSQL multi-model core (`pgvector`, `pg_trgm`, and recursive CTE graphs) that scales seamlessly from zero-infrastructure embedded `PGlite` on developer laptops to managed enterprise PostgreSQL instances, the solution combines pluggable code, configuration, documentation, Mermaid diagram, and cross-language blast-radius extractors with commit-to-commit `git diff` incremental synchronization, pre-ingestion anonymization, resource-guarded local Ollama semantic enrichment, and JQAssistant-parity architectural fitness rules. It exposes this unified knowledge base to external AI coding agents via a single security-hardened Model Context Protocol (MCP) server (`stdio` and Streamable HTTP) and to developers through an integrated VS Code hybrid control plane (RAG Dashboard & Database Lifecycle Controls, Installation Tower, Query Console, Status Bar, AI Chat References bridge, and a future-ready interactive Cytoscape.js Graph RAG explorer), all enforced by strict Separation of Concerns, VS Code-agnostic core layers, and automated quantitative code-quality gates across five core Epics plus a dedicated Graph RAG evolution Epic.

---

## 🎯 1. BMAD Challenge: PostgreSQL vs. Embedded SQLite / Dedicated Graph DBs

### 1.1 BMAD Party-Mode Deliberation

| BMAD Persona | Challenge & Verdict on PostgreSQL | Architectural Constraint Adopted |
| :--- | :--- | :--- |
| **Winston (Architect)** | **"PostgreSQL wins on enterprise longevity and multi-model unification—IF you avoid locking the graph into Apache AGE."** `pgvector` (HNSW + `halfvec` + iterative scans), native `tsvector` + `pg_trgm`, `JSONB`, and Recursive CTEs give you Vector + Lexical + Property Graph + Relational governance in one ACID transaction. However, Apache AGE is **not supported** on AWS RDS, Amazon Aurora, or Google Cloud SQL. | Model the canonical knowledge graph in **standard relational tables (`rag_nodes`, `rag_edges`) + Recursive CTEs** as the mandatory portable core. Treat Apache AGE (openCypher) strictly as an **optional read-projection** on self-hosted/Azure/EDB instances. |
| **Morgan (SRE)** | **"A developer laptop should NOT require Docker or a DBA just to click 'Enable RAG'."** If Epic 1 demands installing Postgres + Docker locally, adoption dies in week 1. Conversely, SQLite hits WAL lock contention on multi-window / NFS mounts and cannot seamlessly scale to shared CI/team RAG. | Implement a **Dual-Tier PostgreSQL Storage Driver (`IRagStorageDriver`)** sharing **100% identical SQL DDL**:<br>1. **Tier 0 (Zero-Infra Local):** `@electric-sql/pglite` + `@electric-sql/pglite-pgvector` (real Postgres WASM on disk under `.rag/pgdata/`, zero Docker).<br>2. **Tier 1 (Local Daemon / Docker):** `pg` (`node-postgres`) against local `pgvector/pgvector:pg17`.<br>3. **Tier 2 (Enterprise Shared):** `pg` against org-managed PostgreSQL with Row-Level Security (RLS), `pg_audit`, and CI-populated baselines. |
| **Mary (Analyst)** | **"Do not marry the DB schema to `codebase-memory-mcp`, `graphify`, or `Ollama`."** Code-graph tools churn rapidly; the database must own a **tool-agnostic canonical ontology**, and extractors must be replaceable plugins. | Every node/edge carries `extractor_id`, `extractor_version`, and `confidence` (`EXTRACTED` / `LSP_RESOLVED` / `SCIP_RESOLVED` / `LLM_INFERRED`). Any parser (`tree-sitter`, `codebase-memory-mcp`, `SCIP`, XML/YAML/Mermaid parsers, `Semgrep`) writes through one strict ingestion DTO. |
| **Amelia (Dev)** | **"Single-process PGlite cannot be opened simultaneously by both the VS Code Extension Host and an external MCP stdio process—and monoliths kill AI-assisted maintenance."** Two OS processes opening the same PGlite `PGDATA` folder will lock it, and >500-LOC god services cause context drift across LLM sessions. | 1. Run a single owning **RAG Bridge / Streamable HTTP MCP endpoint** (`127.0.0.1`) for `PGlite` while `stdio` shims proxy over localhost.<br>2. Enforce strict **Separation of Concerns (SoC)**, **zero `vscode` imports in the core RAG/Storage/MCP packages**, and **mechanical ESLint LOC/complexity/parameter caps** on every file, class, and function. |
| **Sally (UX)** | **"PostgreSQL unlocks features SQLite could never give the user cleanly."** Shared team indexes, instant branch partitioning (`branch_name` + `commit_sha`), SQL-native JQAssistant fitness queries, and zero-copy transition from personal laptop to team server. | Surface the active storage tier (`Embedded PGlite` / `Local Docker PG` / `Enterprise PG`) with full **Database Management controls** (`Start`, `Restart`, `Stop`, data location picker, host/port/DB/user/SecretStorage password, connection test) directly in both the **RAG Dashboard** and **Installation Tower (Floor 1)**, plus a 1-click **"Migrate Local → Enterprise PG"** exporter. |

### 1.2 BMAD 11-Axis Stress-Test (PostgreSQL & Maintainability Risks)

| # | BMAD Axis | Risk Identified | Mandatory Mitigation Baked Into Spec |
| :--- | :--- | :--- | :--- |
| 1 | **Pre-Mortem** | `pgvector` HNSW index build OOMs or falls back to slow sequential scan when filtered by `repo_id` + `entity_type`. | Enable `SET LOCAL hnsw.iterative_scan = strict_order;` (`pgvector` 0.8+), use `halfvec` (50% RAM), and pair composite B-Tree indexes on `(repo_id, branch_name, entity_type)`. |
| 2 | **First Principles** | Vector similarity cannot compute exact blast radius or call chains. | Separate retrieval into **Deterministic Graph Traversal (`WITH RECURSIVE`)** for blast radius/callers and **Hybrid RRF (BM25 `tsvector` + `halfvec` HNSW)** for semantic discovery. |
| 3 | **Red Team** | Prompt injection via repo comments in MCP responses, or secret leakage into shared Postgres. | Pipe all content through `.ragignore` + **Reversible Regex Anonymizer** *before* DB write/embedding. Enforce **read-only MCP tools** by default, `127.0.0.1` binding, and strict `Origin` validation (`403 Forbidden`). |
| 4 | **Multi-Process Safety** | PGlite single-owner lock vs. multiple VS Code windows or CLI agents. | Extension Host manages one lockfile-coordinated **RAG Bridge Service** (`127.0.0.1:<port>` + bearer token) when `tier === 'pglite'`. Real Postgres (`pg.Pool`) bypasses this automatically. |
| 5 | **Embedding Model Drift** | Switching Ollama embedding models (`768d` → `1024d`) breaks a fixed-dimension column. | Store vectors in **`rag_embeddings`** keyed by `(node_id, model_id, chunk_kind)` with model-scoped partial HNSW indexes for zero-downtime re-embedding. |
| 6 | **Git Non-Linear History** | Rebases, squashes, or force-pushes invalidate `git diff <last_sha>..HEAD`. | Verify `git merge-base --is-ancestor <last_sha> HEAD`; fall back automatically to SHA-256 Merkle reconciliation against `rag_files`. |
| 7 | **Ollama Resource Exhaustion** | Background enrichment saturates laptop GPU/RAM during active coding. | Enforce OS resource guard (`freeRamMb >= 2048`, `cpuLoadRatio <= 0.50`), AST-body-hash deduplication, and `OllamaProvider.disconnect()` (`keep_alive: 0`) on drain. |
| 8 | **Cloud Portability** | Enterprise uses AWS RDS / Aurora / Cloud SQL where Apache AGE is disallowed. | Core DDL requires **only `pgvector` and `pg_trgm`** (supported across PGlite, RDS, Aurora, Cloud SQL, Azure, and self-hosted PG). |
| 9 | **JQAssistant Parity** | Teams migrating off JQAssistant + Neo4j lose architectural fitness checks. | Ship declarative `.rag/arch-rules.yaml` compiled to read-only PostgreSQL SQL/CTE queries storing findings in `rag_arch_violations`. |
| 10 | **MCP Token Bloat** | Naive MCP responses dump full files and degrade agent reasoning. | Enforce `max_tokens` progressive disclosure on every MCP read tool; return compact structural/semantic cards first, raw code only via `rag_get_code_snippet`. |
| 11 | **Code Entropy & God Classes** | Rapid multi-story LLM implementation produces bloated 800-LOC services, 7-param functions, and tangled `vscode` imports. | Enforce **Section 3 Quality Gates** (file ≤ 300 LOC, class ≤ 220 LOC, method ≤ 45 LOC, params ≤ 3, complexity ≤ 10, strict unidirectional layers) mechanically via ESLint + CI + dogfooded `.rag/arch-rules.yaml`. |

---

## 🏗️ 2. High-Level Enterprise Architecture

```mermaid
flowchart TB
    subgraph Presentation["Layer 1: Presentation (VS Code Webview — Zero Node/SQL)"]
        UI["RAG Main Tab<br/>(Dashboard & DB Controls | Install Tower | Query Console)"]
        AIChat["AI Chat Tab<br/>(References -> RAG Subgraph Card)"]
        ExportBridge["Export Tab<br/>(Shared Filters & Anonymizer Rules)"]
        CytoscapeUI["[Future Epic 6] Cytoscape.js Graph RAG Canvas<br/>(Interactive Blast Radius & Subgraph Explorer)"]
    end

    subgraph Adapters["Layer 2: Host & Protocol Adapters (Thin Wiring Only)"]
        StatusBar["RagStatusBarManager & Commands"]
        Handler["RagHandler + message.router.ts"]
        McpStdio["RagMcpStdioTransport (stdio)"]
        McpHttp["RagMcpHttpTransport (127.0.0.1 POST /mcp)"]
    end

    subgraph Application["Layer 3: Application Orchestration (Zero vscode Imports)"]
        SyncOrch["RagSyncOrchestratorService"]
        QueryFacade["RagQueryFacadeService"]
        TowerSvc["RagInstallationTowerService"]
        DbLifecycleSvc["RagDatabaseLifecycleService<br/>(Start / Restart / Stop / Config)"]
        RulesSvc["RagArchRulesService"]
        McpDispatch["RagMcpToolDispatcher"]
    end

    subgraph Domain["Layer 4: Domain Workers & Pluggable Extractors (SPI)"]
        GitDelta["RagGitWatermarkService"]
        AnonGate["PreIngestionAnonymizerService"]
        Registry["ExtractorRegistryService"]
        ExtAdapters["AstCode | ConfigIaC | DocMermaid | CrossLangBridge"]
        EmbedSvc["RagEmbeddingService"]
        SemWorker["RagSemanticWorkerService (Ollama Bottom-Up)"]
    end

    subgraph Persistence["Layer 5: Repositories & Pure Utils (SQL Only / Pure Functions)"]
        Repos["RagNodeRepo | RagSearchRepo | RagBlastRadiusRepo | RagWatermarkRepo"]
        Utils["Pure Utils: NodeId | TokenBudget | MermaidBuilder | CytoscapeBuilder | ResourceGuard | GitParse"]
    end

    subgraph Infrastructure["Layer 6: Portable PostgreSQL Drivers (IRagStorageDriver)"]
        PGlite["Tier 0: Embedded PGlite + pgvector"]
        DockerPG["Tier 1: Local Docker Postgres 17/18"]
        EntPG["Tier 2: Enterprise Managed Postgres (RLS)"]
    end

    subgraph Legend["🎨 Legend — Color by Architectural Concern"]
        direction LR
        L1["Presentation / Webview UI"]
        L2["Host & MCP Protocol Adapters"]
        L3["Application Orchestration"]
        L4["Domain Workers & Extractors"]
        L5["Persistence & Pure Utils"]
        L6["PostgreSQL Storage Drivers"]
        L7["Future Graph RAG (Cytoscape.js)"]
    end

    Presentation <--> Handler
    CytoscapeUI -.->|"Future Subgraph JSON"| Handler
    Handler --> Application
    StatusBar --> Application
    McpStdio & McpHttp --> McpDispatch --> Application
    Application --> Domain
    Application --> Persistence
    Domain --> Persistence
    Persistence --> Infrastructure
    DbLifecycleSvc --> Infrastructure

    classDef presentation fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A
    classDef adapters fill:#F3E8FF,stroke:#7E22CE,stroke-width:2px,color:#3B0764
    classDef application fill:#CCFBF1,stroke:#0F766E,stroke-width:2px,color:#134E4A
    classDef domain fill:#FEF3C7,stroke:#B45309,stroke-width:2px,color:#78350F
    classDef persistence fill:#E0E7FF,stroke:#4338CA,stroke-width:2px,color:#312E81
    classDef infrastructure fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef futureGraph fill:#FCE7F3,stroke:#BE185D,stroke-width:2px,stroke-dasharray:5 5,color:#831843

    class UI,AIChat,ExportBridge,L1 presentation
    class StatusBar,Handler,McpStdio,McpHttp,L2 adapters
    class SyncOrch,QueryFacade,TowerSvc,DbLifecycleSvc,RulesSvc,McpDispatch,L3 application
    class GitDelta,AnonGate,Registry,ExtAdapters,EmbedSvc,SemWorker,L4 domain
    class Repos,Utils,L5 persistence
    class PGlite,DockerPG,EntPG,L6 infrastructure
    class CytoscapeUI,L7 futureGraph

    style Presentation fill:#EFF6FF,stroke:#3B82F6,stroke-width:1.5px
    style Adapters fill:#FAF5FF,stroke:#9333EA,stroke-width:1.5px
    style Application fill:#F0FDFA,stroke:#14B8A6,stroke-width:1.5px
    style Domain fill:#FFFBEB,stroke:#D97706,stroke-width:1.5px
    style Persistence fill:#EEF2FF,stroke:#6366F1,stroke-width:1.5px
    style Infrastructure fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style Legend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

#### 🎨 Diagram Color Legend (By Concern)

| Color Swatch | Concern / Architectural Layer | Scope & Ownership |
| :--- | :--- | :--- |
| 🟦 `#DBEAFE` / `#1D4ED8` | **Presentation (Webview UI)** | VS Code Webview components, tabs, and state mirrors (zero Node/SQL). |
| 🟪 `#F3E8FF` / `#7E22CE` | **Host & MCP Adapters** | Thin VS Code IPC handlers, Status Bar, and MCP transports (`stdio` / HTTP). |
| 🟩 `#CCFBF1` / `#0F766E` | **Application Orchestration** | VS Code-agnostic workflows, query facade, rules engine, and MCP dispatcher. |
| 🟨 `#FEF3C7` / `#B45309` | **Domain Workers & Extractors** | Git watermark delta, anonymizer gate, pluggable extractors, Ollama enrichment. |
| 🟦 `#E0E7FF` / `#4338CA` | **Persistence & Pure Utils** | Single-aggregate SQL repositories, row mappers, and pure builders. |
| 🟢 `#DCFCE7` / `#15803D` | **PostgreSQL Storage Drivers** | Portable `IRagStorageDriver` (`PGlite`, Docker PG, Managed Enterprise PG). |
| 🩷 `#FCE7F3` / `#BE185D` *(dashed)* | **Future Graph RAG (Cytoscape.js)** | Pluggable interactive graph explorer, community clusters, and subgraph picker. |

### Core Reuse Invariants (`vscode-file-exporter`)
1. **Local LLM Reuse:** Reuse `OllamaProvider` (`src/services/ai-chat/providers/local/ollama.provider.ts`) and `OpenAiCompatibleProvider` via a thin adapter for model discovery, status probing, streaming, and `keep_alive: 0` memory unloading.
2. **Git Parsing Reuse:** Reuse NUL-delimited Git parsing patterns from `GitService` (`src/services/git.service.ts`) inside pure helper `rag-git-diff-parser.util.ts`.
3. **Diff Review Reuse:** Reuse `AiChatYamlDiffService` (`src/services/ai-chat/ai-chat-yaml-diff.service.ts`) to preview `.vscode/mcp.json`, `.mcp.json`, and `.rag/arch-rules.yaml` changes in the native VS Code Diff Editor before saving.
4. **Security & Anonymization Reuse:** Reuse Export Tab's regex anonymization rules and `.gitignore`/`.copilotignore` resolution inside `PreIngestionAnonymizerService` before any text enters PostgreSQL or Ollama.

### 2.1 Future Evolution: Interactive Graph RAG with Cytoscape.js

To keep the platform evolutive without coupling the core PostgreSQL database or Epics 1–5 to a specific UI rendering library, Graph RAG visualization is designed behind a pure **Graph Projection Adapter (`IRagGraphProjectionAdapter`)**. In a future phase (**Epic 6**), the canonical `rag_nodes` and `rag_edges` tables can project filtered subgraphs (blast radius, cross-language protocol flows, architectural rule violations, or module communities) directly into an interactive **Cytoscape.js** canvas inside the RAG Query Console.

```mermaid
flowchart LR
    subgraph PGCore["Canonical PostgreSQL Graph (Storage)"]
        NodesTbl["rag_nodes + rag_semantic_contexts"]
        EdgesTbl["rag_edges (CALLS / CALLS_REMOTE / CONFIGURES / DOCUMENTS)"]
        BlastCTE["rag_compute_blast_radius() Recursive CTE"]
    end

    subgraph Projection["Graph Projection Layer (Pure & Pluggable)"]
        Facade["RagQueryFacadeService"]
        CytoBuilder["rag-cytoscape-builder.util.ts<br/>(IRagGraphProjectionAdapter)"]
        SubgraphCap["Node Cap & Progressive Depth Filter<br/>(max 250 nodes / layout hints)"]
    end

    subgraph CytoscapeCanvas["Interactive Cytoscape.js Graph RAG UI (Future Epic 6)"]
        Canvas["Cytoscape.js Canvas<br/>(dagre / fcose / concentric layouts)"]
        Inspector["Node Inspector Panel<br/>(Ollama Semantic Card + file:line Jump)"]
        BridgeAI["+ Attach Selected Subgraph to AI Chat"]
    end

    subgraph GraphLegend["🎨 Legend — Graph RAG Flow Concerns"]
        direction LR
        GL1["PostgreSQL Canonical Source"]
        GL2["Pure Projection & Filtering"]
        GL3["Cytoscape.js Interactive Canvas"]
        GL4["AI Chat / Editor Integration"]
    end

    NodesTbl & EdgesTbl --> BlastCTE --> Facade
    Facade --> CytoBuilder --> SubgraphCap
    SubgraphCap -.->|"Cytoscape JSON { nodes, edges }"| Canvas
    Canvas --> Inspector
    Canvas --> BridgeAI

    classDef pgSource fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef projection fill:#E0E7FF,stroke:#4338CA,stroke-width:2px,color:#312E81
    classDef cytoFuture fill:#FCE7F3,stroke:#BE185D,stroke-width:2px,stroke-dasharray:5 5,color:#831843
    classDef uiBridge fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A

    class NodesTbl,EdgesTbl,BlastCTE,GL1 pgSource
    class Facade,CytoBuilder,SubgraphCap,GL2 projection
    class Canvas,Inspector,GL3 cytoFuture
    class BridgeAI,GL4 uiBridge

    style PGCore fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style Projection fill:#EEF2FF,stroke:#6366F1,stroke-width:1.5px
    style CytoscapeCanvas fill:#FDF2F8,stroke:#EC4899,stroke-width:1.5px,stroke-dasharray:5 5
    style GraphLegend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

| Color Swatch | Graph RAG Flow Concern | Purpose |
| :--- | :--- | :--- |
| 🟢 `#DCFCE7` / `#15803D` | **PostgreSQL Canonical Source** | Single source of truth (`rag_nodes`, `rag_edges`, recursive CTEs — zero Neo4j). |
| 🟦 `#E0E7FF` / `#4338CA` | **Pure Projection & Filtering** | Transforms canonical DTOs into Cytoscape `{ elements: { nodes, edges } }` with node caps. |
| 🩷 `#FCE7F3` / `#BE185D` *(dashed)* | **Cytoscape.js Interactive Canvas** | Pan/zoom, expand-neighbors on click, risk-colored blast radius & rule violations. |
| 🟦 `#DBEAFE` / `#1D4ED8` | **AI Chat / Editor Integration** | Jump directly to `file:line` or send user-selected graph clusters to `AI Chat → References`. |

---

## 📐 3. Enterprise Coding Standards, Separation of Concerns & Quantitative Quality Gates

Every TypeScript and Webview JavaScript file produced across Epics 1–6 **MUST** comply with the following enterprise standards. These rules are **non-negotiable** and mechanically verified by ESLint, TypeScript `strict: true`, unit tests, and self-dogfooded architectural rules.

### 3.1 Quantitative Code Budgets (Hard Enforcement Thresholds)

| Dimension | Soft Target (Ideal) | Hard Cap (CI / ESLint Fails Above) | Refactoring Rule When Exceeded |
| :--- | :---: | :---: | :--- |
| **Lines of Code per File** *(excluding blanks & comments)* | ≤ 200 LOC | **300 LOC** *(tests: 450 LOC)* | Split by cohesive sub-responsibility into dedicated sibling files. |
| **Lines of Code per Class** | ≤ 150 LOC | **220 LOC** | Extract collaborator service, mapper, or pure `*.util.ts` helper. |
| **Public Classes per File** | 1 | **1** | Never declare multiple exported classes in one file. |
| **Methods per Class** | ≤ 7 | **10** | Split read/write or orchestration/transformation concerns. |
| **Lines of Code per Method / Function** *(excluding blanks & comments)* | ≤ 25 LOC | **45 LOC** | Decompose into named private helpers or pure `*.util.ts` functions. |
| **Parameters per Function / Method** | ≤ 2 | **3** | Replace ≥ 3 positional arguments with a single typed `*Request` / `*Options` DTO interface. |
| **Constructor DI Dependencies per Class** | ≤ 4 | **5** | Group related collaborators behind a focused facade or split the class. |
| **Cyclomatic Complexity (`complexity`)** | ≤ 7 | **10** | Replace deep `if/else` chains with strategy maps, polymorphism, or early returns. |
| **Block Nesting Depth (`max-depth`)** | ≤ 2 | **3** | Mandatory guard clauses and early returns; invert negative conditions first. |
| **Inline SQL Length** | ≤ 25 lines | **50 lines** | Move complex CTEs / hybrid queries into named SQL constants or PostgreSQL functions in `migrations/`. |

### 3.2 Strict Layering & Separation of Concerns (Unidirectional Dependency Matrix)

| Layer | Directory Scope | Allowed Responsibilities | Strictly Forbidden | Allowed Imports |
| :--- | :--- | :--- | :--- | :--- |
| **1. Presentation (Webview)** | `src/webview/components/rag-tab/` | DOM rendering, state mirror, dispatching typed IPC messages. | Business logic, SQL, regex parsing of code, `node:*` APIs. | Webview core helpers only. |
| **2. VS Code Host Adapters** | `src/handlers/rag*.handler.ts`, `src/views/rag-*.ts` | IPC message routing (≤ 15 LOC per action), VS Code notifications, Status Bar, SecretStorage lookup. | Direct SQL, Git CLI spawning, Ollama HTTP calls, AST parsing. | `vscode`, `interfaces/`, `services/rag/` facades. |
| **3. MCP Transport Adapters** | `src/mcp/transports/` | `stdio` JSON-RPC framing, `Streamable HTTP` server, `Origin`/Bearer security checks. | Direct SQL, business logic, `vscode` imports. | `node:http`, `mcp/contracts/`, `mcp/rag-mcp-tool.dispatcher.ts`. |
| **4. Application Services** | `src/services/rag/*.service.ts` | Workflow coordination, transactions, retry/backpressure policies, event emission. | Raw SQL strings (must call repositories), `vscode` imports (inject small host callbacks instead). | `interfaces/`, `constants/`, `repositories/`, `extractors/`, `utils/`. |
| **5. Domain Extractors** | `src/services/rag/extractors/` | Stateless parsing of anonymized file text → canonical DTOs (`RagExtractionResult`). | Direct DB writes, `vscode` imports, reading un-anonymized secrets. | `interfaces/`, `constants/`, `utils/`. |
| **6. Repositories** | `src/services/rag/storage/repositories/` | Parameterized SQL queries and DB-row ↔ Domain-DTO mapping ONLY. | Business workflows, Git, Ollama, `vscode` imports, concrete driver instantiation. | `interfaces/` (`IRagStorageDriver`), `constants/`, `utils/`. |
| **7. Storage Drivers** | `src/services/rag/storage/drivers/` | Connection lifecycle, pooling, TLS, transaction wrappers, migration execution. | Domain knowledge, entity-specific queries, `vscode` imports. | `interfaces/`, `pg`, `@electric-sql/pglite`. |
| **8. Pure Utilities** | `src/services/rag/utils/` | Deterministic pure functions (SHA-256 IDs, token estimation, RRF scoring, Mermaid formatting, Git diff line parsing). | Any I/O (`fs`, `http`, `child_process`, DB), global mutable state, `vscode` imports. | `interfaces/`, `constants/`, pure `node:crypto` only. |

> **Portability Invariant (Enterprise CI Readiness):** Because Layers 3–8 contain **zero `import * as vscode` statements**, the entire RAG indexing engine, architectural rules runner, and MCP server can execute identically inside VS Code, headless CI/CD pipelines (GitHub Actions / GitLab CI), and standalone `stdio` CLI processes.

### 3.3 Dedicated File Taxonomy & Self-Describing Code Conventions

1. **Deterministic File Naming Suffixes:**
   - `*.interface.ts` — Pure TypeScript types, SPI contracts, and DTOs (zero runtime code).
   - `*.constants.ts` — Frozen `as const` configuration defaults, limits, SQL identifiers, error codes (zero magic strings/numbers in logic files).
   - `*.util.ts` — Pure, stateless, side-effect-free helper functions (100% unit-testable without mocks).
   - `*.mapper.ts` — Explicit DB-row ↔ Domain-DTO translation functions (keeps repositories lean and prevents SQL column leaks).
   - `*.driver.ts` — Storage engine transport implementations (`pglite.driver.ts`, `postgres-pool.driver.ts`).
   - `*.repository.ts` — Single-aggregate SQL persistence (`rag-node.repository.ts`, `rag-search.repository.ts`, `rag-blast-radius.repository.ts`, `rag-watermark.repository.ts`).
   - `*.extractor.ts` — Pluggable parser/linker implementing `IRagExtractorPlugin`.
   - `*.service.ts` — Single-responsibility orchestrator or domain worker.
   - `*.handler.ts` — Thin VS Code Webview IPC router.
   - `*.transport.ts` — Wire-level MCP transport (`stdio` / `Streamable HTTP`).
   - `*.component.js` — Isolated Webview UI component module.
   - `*.spec.ts` — Co-located or mirrored automated tests covering happy path, edge cases, and failure modes.
2. **Self-Describing Naming & Readability Rules:**
   - **Intention-Revealing Identifiers:** Name methods as `<verb><DomainNoun>` (e.g., `computeDeterministicNodeId`, `upsertExtractedFileGraph`, `assertValidLocalOrigin`, `selectPendingEnrichmentBatch`). Never use vague names (`handleData`, `process`, `doSync`, `helper`, `manager2`).
   - **Boolean Prefixes:** All boolean variables, fields, and predicates must begin with `is`, `has`, `can`, `should`, or `allow` (e.g., `isAncestorCommit`, `hasPgvectorExtension`, `shouldSkipTrivialSymbol`).
   - **No Cryptic Abbreviations:** Forbidden in public APIs and filenames: `mgr`, `svc`, `cfg`, `tmp`, `res`, `val`, `idx`, `fn`. Standard domain acronyms (`rag`, `mcp`, `ast`, `sql`, `git`, `sha256`, `dto`, `rrf`, `loc`) are allowed consistently.
   - **Structured Error Taxonomy:** Throw typed domain errors (`RagStorageError`, `RagGitWatermarkError`, `RagSecurityViolationError`, `RagEnrichmentError`) carrying a machine-readable `code` and safe diagnostic `context` (never swallow exceptions with empty `catch {}` blocks).
   - **TSDoc Contracts (Intent, Not Noise):** Every exported interface, class, and public method must carry a concise TSDoc header documenting *responsibility*, *invariants*, and *error conditions*. Never write redundant comments that restate syntax (`// increment i`).
   - **Immutability by Default:** Use `readonly` properties on DTOs/SPIs and `const` everywhere; never mutate input request objects inside services or utilities.

### 3.4 Automated Enforcement (ESLint Ruleset for `src/services/rag/**` & `src/mcp/**`)

Add this scoped override block to `.eslintrc.json` (or `eslint.config.mjs`) during Story 1.1 so every commit and LLM patch is checked automatically:

```json
{
  "overrides": [
    {
      "files": ["src/services/rag/**/*.ts", "src/mcp/**/*.ts", "src/handlers/rag*.ts"],
      "rules": {
        "max-lines": ["error", { "max": 300, "skipBlankLines": true, "skipComments": true }],
        "max-lines-per-function": ["error", { "max": 45, "skipBlankLines": true, "skipComments": true }],
        "max-params": ["error", 3],
        "complexity": ["error", 10],
        "max-depth": ["error", 3],
        "max-classes-per-file": ["error", 1],
        "no-magic-numbers": ["warn", { "ignore": [-1, 0, 1, 2], "ignoreArrayIndexes": true, "enforceConst": true }],
        "@typescript-eslint/explicit-function-return-type": ["error", { "allowExpressions": true }],
        "@typescript-eslint/explicit-member-accessibility": ["error", { "accessibility": "explicit" }],
        "@typescript-eslint/no-explicit-any": "error",
        "@typescript-eslint/no-floating-promises": "error"
      }
    },
    {
      "files": ["src/services/rag/**/*.ts", "src/mcp/**/*.ts"],
      "rules": {
        "no-restricted-imports": [
          "error",
          {
            "paths": [
              {
                "name": "vscode",
                "message": "Core RAG/Storage/MCP layers must remain VS Code-agnostic for CI/CLI portability. Inject host callbacks via interfaces instead."
              }
            ]
          }
        ]
      }
    },
    {
      "files": ["src/services/rag/**/*.spec.ts", "src/mcp/**/*.spec.ts"],
      "rules": {
        "max-lines": ["error", { "max": 450, "skipBlankLines": true, "skipComments": true }],
        "max-lines-per-function": "off",
        "no-magic-numbers": "off"
      }
    }
  ]
}
```

---

## 🗄️ 4. Exact PostgreSQL Database Contract (Tool-Agnostic Canonical Schema)

File: `src/services/rag/storage/migrations/001_init_canonical_rag.sql`

```sql
-- ============================================================================
-- Enterprise Evolutive RAG — Canonical Tool-Agnostic PostgreSQL Schema (v1.0)
-- Compatible with: PGlite (PG 17/19 WASM), Docker PG 17/18, AWS RDS, Aurora,
--                  Google Cloud SQL, Azure Flexible Server, Self-Hosted PG.
-- Required Extensions: pgvector, pg_trgm (zero dependency on Neo4j or AGE)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ----------------------------------------------------------------------------
-- 1. Repositories & Multi-Tenant Enterprise Scope
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_repositories (
    repo_id            TEXT PRIMARY KEY,              -- deterministic sha256(normalized_remote_or_root)
    tenant_id          TEXT NOT NULL DEFAULT 'local', -- enterprise RLS isolation key
    name               TEXT NOT NULL,
    root_path          TEXT NOT NULL,
    remote_url         TEXT,
    default_branch     TEXT NOT NULL DEFAULT 'main',
    active_embed_model TEXT NOT NULL DEFAULT 'nomic-embed-text',
    active_embed_dims  INT  NOT NULL DEFAULT 768,
    metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Git Commit Watermarks (Branch-Aware Incremental Diff Tracking)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_sync_watermarks (
    repo_id             TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name         TEXT NOT NULL,
    last_commit_sha     TEXT NOT NULL,
    last_commit_at      TIMESTAMPTZ,
    schema_version      INT  NOT NULL DEFAULT 1,
    sync_mode           TEXT NOT NULL CHECK (sync_mode IN ('full', 'git_diff', 'merkle_fallback')),
    files_indexed       INT  NOT NULL DEFAULT 0,
    nodes_count         INT  NOT NULL DEFAULT 0,
    edges_count         INT  NOT NULL DEFAULT 0,
    semantic_coverage   REAL NOT NULL DEFAULT 0.0,    -- 0.0 .. 1.0
    duration_ms         INT  NOT NULL DEFAULT 0,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (repo_id, branch_name)
);

-- ----------------------------------------------------------------------------
-- 3. Indexed Files Registry (Merkle Fallback + Anonymization Provenance)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_files (
    file_id            TEXT PRIMARY KEY,              -- sha256(repo_id || ':' || branch || ':' || rel_path)
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name        TEXT NOT NULL,
    rel_path           TEXT NOT NULL,
    language           TEXT NOT NULL DEFAULT 'unknown',
    file_category      TEXT NOT NULL CHECK (file_category IN (
                           'code', 'config', 'iac', 'doc', 'diagram', 'schema', 'test', 'other'
                       )),
    content_sha256     TEXT NOT NULL,
    size_bytes         BIGINT NOT NULL DEFAULT 0,
    line_count         INT NOT NULL DEFAULT 0,
    anonymized         BOOLEAN NOT NULL DEFAULT FALSE,
    is_ephemeral_dirty BOOLEAN NOT NULL DEFAULT FALSE,
    parse_status       TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok', 'partial', 'skipped', 'error')),
    parse_error        TEXT,
    last_commit_sha    TEXT,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repo_id, branch_name, rel_path)
);

CREATE INDEX IF NOT EXISTS idx_rag_files_repo_branch ON rag_files (repo_id, branch_name);
CREATE INDEX IF NOT EXISTS idx_rag_files_category    ON rag_files (repo_id, file_category);

-- ----------------------------------------------------------------------------
-- 4. Canonical Knowledge Graph: Nodes (100% Tool-Agnostic)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_nodes (
    node_id            TEXT PRIMARY KEY,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name        TEXT NOT NULL,
    file_id            TEXT REFERENCES rag_files(file_id) ON DELETE CASCADE,
    entity_type        TEXT NOT NULL CHECK (entity_type IN (
                           'repository', 'package', 'module', 'file',
                           'class', 'interface', 'struct', 'enum',
                           'method', 'function', 'field',
                           'config_file', 'config_key', 'iac_resource',
                           'doc_file', 'doc_section', 'adr',
                           'diagram_file', 'diagram_node',
                           'api_endpoint', 'event_topic', 'db_table', 'test_case'
                       )),
    name               TEXT NOT NULL,
    qualified_name     TEXT NOT NULL,
    language           TEXT NOT NULL DEFAULT 'unknown',
    rel_path           TEXT,
    start_line         INT,
    end_line           INT,
    signature          TEXT,
    visibility         TEXT,
    ast_body_hash      TEXT,
    metrics            JSONB NOT NULL DEFAULT '{}'::jsonb,
    attributes         JSONB NOT NULL DEFAULT '{}'::jsonb,
    extractor_id       TEXT NOT NULL,
    extractor_version  TEXT NOT NULL DEFAULT '1.0.0',
    confidence         TEXT NOT NULL DEFAULT 'EXTRACTED' CHECK (confidence IN (
                           'EXTRACTED', 'LSP_RESOLVED', 'SCIP_RESOLVED', 'LLM_INFERRED'
                       )),
    search_tokens      TEXT NOT NULL DEFAULT '',
    search_tsv         TSVECTOR GENERATED ALWAYS AS (
                           setweight(to_tsvector('simple', coalesce(name, '')), 'A') ||
                           setweight(to_tsvector('simple', coalesce(qualified_name, '')), 'B') ||
                           setweight(to_tsvector('english', coalesce(search_tokens, '')), 'C')
                       ) STORED,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repo_id, branch_name, entity_type, qualified_name)
);

CREATE INDEX IF NOT EXISTS idx_rag_nodes_repo_type   ON rag_nodes (repo_id, branch_name, entity_type);
CREATE INDEX IF NOT EXISTS idx_rag_nodes_file        ON rag_nodes (file_id);
CREATE INDEX IF NOT EXISTS idx_rag_nodes_qname_trgm  ON rag_nodes USING GIN (qualified_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_rag_nodes_tsv         ON rag_nodes USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_rag_nodes_attrs_gin   ON rag_nodes USING GIN (attributes jsonb_path_ops);

-- ----------------------------------------------------------------------------
-- 5. Canonical Knowledge Graph: Directed Typed Edges
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_edges (
    edge_id            TEXT PRIMARY KEY,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name        TEXT NOT NULL,
    source_node_id     TEXT NOT NULL REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    target_node_id     TEXT NOT NULL REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    edge_type          TEXT NOT NULL CHECK (edge_type IN (
                           'CONTAINS', 'IMPORTS', 'EXPORTS',
                           'CALLS', 'CALLS_REMOTE',
                           'INHERITS', 'IMPLEMENTS', 'USES_TYPE', 'INSTANTIATES',
                           'CONFIGURES', 'READS_CONFIG', 'DEPLOYS',
                           'PRODUCES_EVENT', 'CONSUMES_EVENT',
                           'READS_TABLE', 'WRITES_TABLE',
                           'DOCUMENTS', 'MENTIONS', 'SUPERSEDES', 'TESTS'
                       )),
    weight             REAL NOT NULL DEFAULT 1.0,
    confidence         TEXT NOT NULL DEFAULT 'EXTRACTED' CHECK (confidence IN (
                           'EXTRACTED', 'LSP_RESOLVED', 'SCIP_RESOLVED', 'LLM_INFERRED'
                       )),
    extractor_id       TEXT NOT NULL,
    evidence           JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_node_id, target_node_id, edge_type, extractor_id)
);

CREATE INDEX IF NOT EXISTS idx_rag_edges_src       ON rag_edges (source_node_id, edge_type);
CREATE INDEX IF NOT EXISTS idx_rag_edges_dst       ON rag_edges (target_node_id, edge_type);
CREATE INDEX IF NOT EXISTS idx_rag_edges_repo_type ON rag_edges (repo_id, branch_name, edge_type);

-- ----------------------------------------------------------------------------
-- 6. Local LLM Semantic Contexts (Versioned by AST Body Hash & Model)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_semantic_contexts (
    node_id            TEXT PRIMARY KEY REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    ast_body_hash      TEXT NOT NULL,
    llm_provider       TEXT NOT NULL,
    llm_model          TEXT NOT NULL,
    summary            TEXT NOT NULL,
    structured_context JSONB NOT NULL,
    domain_tags        TEXT[] NOT NULL DEFAULT '{}',
    prompt_tokens      INT NOT NULL DEFAULT 0,
    completion_tokens  INT NOT NULL DEFAULT 0,
    generated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rag_semantic_repo_hash ON rag_semantic_contexts (repo_id, ast_body_hash);
CREATE INDEX IF NOT EXISTS idx_rag_semantic_tags      ON rag_semantic_contexts USING GIN (domain_tags);

-- ----------------------------------------------------------------------------
-- 7. Decoupled Multi-Model Vector Store (halfvec HNSW — Zero Lock-In)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_embeddings (
    node_id            TEXT NOT NULL REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name        TEXT NOT NULL,
    model_id           TEXT NOT NULL,
    dimensions         INT  NOT NULL,
    chunk_kind         TEXT NOT NULL DEFAULT 'composite' CHECK (chunk_kind IN (
                           'signature', 'semantic', 'composite', 'doc_chunk'
                       )),
    content_hash       TEXT NOT NULL,
    embedding          halfvec NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (node_id, model_id, chunk_kind)
);

CREATE INDEX IF NOT EXISTS idx_rag_embed_repo_model ON rag_embeddings (repo_id, branch_name, model_id);

CREATE INDEX IF NOT EXISTS idx_rag_embed_hnsw_768
    ON rag_embeddings
    USING hnsw ((embedding::halfvec(768)) halfvec_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE dimensions = 768;

CREATE INDEX IF NOT EXISTS idx_rag_embed_hnsw_1024
    ON rag_embeddings
    USING hnsw ((embedding::halfvec(1024)) halfvec_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE dimensions = 1024;

-- ----------------------------------------------------------------------------
-- 8. Async Enrichment Queue (Crash-Safe Bottom-Up Ollama Worker Queue)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_enrichment_queue (
    job_id             BIGSERIAL PRIMARY KEY,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    node_id            TEXT NOT NULL REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    tier               SMALLINT NOT NULL,
    priority           INT NOT NULL DEFAULT 100,
    ast_body_hash      TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
                           'pending', 'processing', 'done', 'failed', 'skipped'
                       )),
    attempts           SMALLINT NOT NULL DEFAULT 0,
    last_error         TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (node_id, ast_body_hash)
);

CREATE INDEX IF NOT EXISTS idx_rag_queue_poll ON rag_enrichment_queue (status, tier ASC, priority DESC, job_id ASC);

-- ----------------------------------------------------------------------------
-- 9. JQAssistant-Parity Architectural Fitness Rules & Violations
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_arch_rules (
    rule_id            TEXT PRIMARY KEY,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    name               TEXT NOT NULL,
    severity           TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'error', 'blocker')),
    description        TEXT NOT NULL,
    sql_check          TEXT NOT NULL,
    enabled            BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rag_arch_violations (
    violation_id       BIGSERIAL PRIMARY KEY,
    rule_id            TEXT NOT NULL REFERENCES rag_arch_rules(rule_id) ON DELETE CASCADE,
    repo_id            TEXT NOT NULL REFERENCES rag_repositories(repo_id) ON DELETE CASCADE,
    branch_name        TEXT NOT NULL,
    commit_sha         TEXT NOT NULL,
    source_node_id     TEXT REFERENCES rag_nodes(node_id) ON DELETE CASCADE,
    target_node_id     TEXT REFERENCES rag_nodes(node_id) ON DELETE SET NULL,
    message            TEXT NOT NULL,
    evidence           JSONB NOT NULL DEFAULT '{}'::jsonb,
    detected_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 10. Non-Content Telemetry & Retrieval Evaluation Log
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_query_telemetry (
    event_id           BIGSERIAL PRIMARY KEY,
    repo_id            TEXT NOT NULL,
    mcp_tool           TEXT NOT NULL,
    duration_ms        INT  NOT NULL,
    result_count       INT  NOT NULL,
    tokens_returned    INT  NOT NULL,
    client_name        TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 11. Built-In SQL Function: Deterministic Blast Radius (Recursive CTE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rag_compute_blast_radius(
    p_repo_id       TEXT,
    p_branch_name   TEXT,
    p_seed_node_ids TEXT[],
    p_max_depth     INT DEFAULT 4,
    p_edge_types    TEXT[] DEFAULT ARRAY[
        'CALLS','CALLS_REMOTE','IMPORTS','INHERITS','IMPLEMENTS',
        'READS_CONFIG','CONFIGURES','CONSUMES_EVENT','PRODUCES_EVENT',
        'READS_TABLE','WRITES_TABLE','TESTS'
    ]
)
RETURNS TABLE (
    node_id         TEXT,
    qualified_name  TEXT,
    entity_type     TEXT,
    language        TEXT,
    rel_path        TEXT,
    start_line      INT,
    hop_depth       INT,
    via_edge_type   TEXT,
    min_confidence  TEXT,
    path_ids        TEXT[]
)
LANGUAGE SQL STABLE AS $$
WITH RECURSIVE impact AS (
    SELECT
        n.node_id,
        n.qualified_name,
        n.entity_type,
        n.language,
        n.rel_path,
        n.start_line,
        0 AS hop_depth,
        'SEED'::TEXT AS via_edge_type,
        n.confidence AS min_confidence,
        ARRAY[n.node_id] AS path_ids
    FROM rag_nodes n
    WHERE n.repo_id = p_repo_id
      AND n.branch_name = p_branch_name
      AND n.node_id = ANY(p_seed_node_ids)

    UNION ALL

    SELECT
        caller.node_id,
        caller.qualified_name,
        caller.entity_type,
        caller.language,
        caller.rel_path,
        caller.start_line,
        imp.hop_depth + 1,
        e.edge_type,
        CASE
            WHEN imp.min_confidence = 'LLM_INFERRED' OR e.confidence = 'LLM_INFERRED' THEN 'LLM_INFERRED'
            WHEN imp.min_confidence = 'EXTRACTED'    OR e.confidence = 'EXTRACTED'    THEN 'EXTRACTED'
            ELSE e.confidence
        END,
        imp.path_ids || caller.node_id
    FROM impact imp
    JOIN rag_edges e
      ON e.target_node_id = imp.node_id
     AND e.repo_id = p_repo_id
     AND e.branch_name = p_branch_name
     AND e.edge_type = ANY(p_edge_types)
    JOIN rag_nodes caller
      ON caller.node_id = e.source_node_id
    WHERE imp.hop_depth < p_max_depth
      AND NOT (caller.node_id = ANY(imp.path_ids))
)
SELECT DISTINCT ON (impact.node_id)
    impact.node_id,
    impact.qualified_name,
    impact.entity_type,
    impact.language,
    impact.rel_path,
    impact.start_line,
    impact.hop_depth,
    impact.via_edge_type,
    impact.min_confidence,
    impact.path_ids
FROM impact
ORDER BY impact.node_id, impact.hop_depth ASC;
$$;
```

---

## 🧩 5. Exact TypeScript Contracts (Modular Interface Suite)

To respect the **≤ 300 LOC per file** and **Single Responsibility** mandates, contracts are split into four cohesive, self-describing interface files under `src/interfaces/rag/` and re-exported from `src/interfaces/rag/index.ts`.

### 5.1 `src/interfaces/rag/rag-ontology.interface.ts`

```typescript
/** Canonical, tool-agnostic entity kinds stored in `rag_nodes`. */
export type RagEntityType =
  | 'repository' | 'package' | 'module' | 'file'
  | 'class' | 'interface' | 'struct' | 'enum'
  | 'method' | 'function' | 'field'
  | 'config_file' | 'config_key' | 'iac_resource'
  | 'doc_file' | 'doc_section' | 'adr'
  | 'diagram_file' | 'diagram_node'
  | 'api_endpoint' | 'event_topic' | 'db_table' | 'test_case';

/** Canonical directed relationship kinds stored in `rag_edges`. */
export type RagEdgeType =
  | 'CONTAINS' | 'IMPORTS' | 'EXPORTS'
  | 'CALLS' | 'CALLS_REMOTE'
  | 'INHERITS' | 'IMPLEMENTS' | 'USES_TYPE' | 'INSTANTIATES'
  | 'CONFIGURES' | 'READS_CONFIG' | 'DEPLOYS'
  | 'PRODUCES_EVENT' | 'CONSUMES_EVENT'
  | 'READS_TABLE' | 'WRITES_TABLE'
  | 'DOCUMENTS' | 'MENTIONS' | 'SUPERSEDES' | 'TESTS';

/** Provenance confidence level attached to every extracted node and edge. */
export type RagConfidence = 'EXTRACTED' | 'LSP_RESOLVED' | 'SCIP_RESOLVED' | 'LLM_INFERRED';

/** High-level file classification stored in `rag_files`. */
export type RagFileCategory = 'code' | 'config' | 'iac' | 'doc' | 'diagram' | 'schema' | 'test' | 'other';

/** Immutable node ingestion DTO emitted by any pluggable extractor. */
export interface RagCanonicalNodeInput {
  readonly entityType: RagEntityType;
  readonly name: string;
  readonly qualifiedName: string;
  readonly language: string;
  readonly relPath?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly signature?: string;
  readonly visibility?: string;
  readonly astBodyHash?: string;
  readonly rawTextForEmbedding?: string;
  readonly searchTokens?: string;
  readonly metrics?: Readonly<Record<string, number>>;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly confidence: RagConfidence;
}

/** Evidence metadata anchoring an edge to an exact source location or protocol contract. */
export interface RagEdgeEvidence {
  readonly relPath?: string;
  readonly line?: number;
  readonly snippet?: string;
  readonly protocol?: string;
  readonly topic?: string;
}

/** Immutable directed edge ingestion DTO emitted by any pluggable extractor. */
export interface RagCanonicalEdgeInput {
  readonly sourceQualifiedName: string;
  readonly sourceEntityType: RagEntityType;
  readonly targetQualifiedName: string;
  readonly targetEntityType: RagEntityType;
  readonly edgeType: RagEdgeType;
  readonly weight?: number;
  readonly confidence: RagConfidence;
  readonly evidence?: RagEdgeEvidence;
}
```

### 5.2 `src/interfaces/rag/rag-storage.interface.ts`

```typescript
export type RagStorageTier = 'pglite' | 'postgres-local' | 'postgres-enterprise';

/** Storage configuration resolved from VS Code settings and SecretStorage. */
export interface RagStorageConfig {
  readonly tier: RagStorageTier;
  readonly pgliteDataDir: string;
  readonly localPgDataDir?: string;
  readonly host?: string;
  readonly port?: number;
  readonly databaseName?: string;
  readonly username?: string;
  readonly passwordSecretRef?: string;
  readonly connectionStringSecretRef?: string;
  readonly dockerContainerName?: string;
  readonly dockerImage?: string;
  readonly tenantId: string;
  readonly sslMode?: 'disable' | 'require' | 'verify-full';
}

/** Local LLM enrichment and hardware resource-guard configuration. */
export interface RagEnrichmentConfig {
  readonly isEnabled: boolean;
  readonly providerTargetId: string;
  readonly llmModel: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
  readonly maxCpuLoadRatio: number;
  readonly minFreeRamMb: number;
  readonly shouldAutoUnloadOllamaOnDrain: boolean;
  readonly skipTrivialLocThreshold: number;
}

/** Diagnostic snapshot returned by `IRagStorageDriver.healthCheck()`. */
export interface RagStorageHealth {
  readonly isHealthy: boolean;
  readonly pgVersion?: string;
  readonly hasPgvector: boolean;
  readonly hasTrgm: boolean;
  readonly latencyMs: number;
  readonly errorMessage?: string;
}

/** Minimal query executor passed inside database transactions. */
export interface IRagQueryExecutor {
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<{ readonly rows: TRow[]; readonly rowCount: number }>;
}

/** Portable PostgreSQL Storage Driver SPI (PGlite Tier 0 <-> node-postgres Tier 1/2). */
export interface IRagStorageDriver extends IRagQueryExecutor {
  readonly tier: RagStorageTier;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  healthCheck(): Promise<RagStorageHealth>;
  withTransaction<TResult>(
    work: (transaction: IRagQueryExecutor) => Promise<TResult>
  ): Promise<TResult>;
}

/** Runtime lifecycle state exposed to Dashboard & Installation Tower controls. */
export type RagDatabaseRuntimeState =
  | 'unconfigured' | 'stopped' | 'starting' | 'running' | 'restarting' | 'stopping' | 'error';

/** Supported database control actions invoked from Dashboard or Installation Tower Floor 1. */
export type RagDatabaseLifecycleAction = 'start' | 'restart' | 'stop' | 'test-connection' | 'apply-config';

/** Sanitized runtime snapshot safe to send to Webview UI (never contains plaintext passwords). */
export interface RagDatabaseStatusSnapshot {
  readonly tier: RagStorageTier;
  readonly state: RagDatabaseRuntimeState;
  readonly dataLocation: string;
  readonly host?: string;
  readonly port?: number;
  readonly databaseName?: string;
  readonly username?: string;
  readonly hasStoredPassword: boolean;
  readonly pgVersion?: string;
  readonly hasPgvector: boolean;
  readonly hasTrgm: boolean;
  readonly diskUsageBytes?: number;
  readonly uptimeSeconds?: number;
  readonly latencyMs?: number;
  readonly lastError?: string;
}

/**
 * Configuration update DTO submitted from Dashboard or Installation Tower Floor 1.
 * `password` is write-only: persisted immediately to VS Code SecretStorage and never written to settings.json.
 */
export interface RagDatabaseConfigUpdateRequest {
  readonly tier: RagStorageTier;
  readonly dataLocation: string;
  readonly host?: string;
  readonly port?: number;
  readonly databaseName?: string;
  readonly username?: string;
  readonly password?: string;
  readonly sslMode?: 'disable' | 'require' | 'verify-full';
  readonly tenantId: string;
  readonly dockerImage?: string;
  readonly dockerContainerName?: string;
  readonly dataMigrationMode?: 'keep' | 'initialize-fresh' | 'copy-existing';
  readonly shouldRestartAfterSave?: boolean;
}

/** Tier-aware database lifecycle and configuration manager (zero vscode imports; secrets injected). */
export interface IRagDatabaseLifecycleService {
  getStatus(): Promise<RagDatabaseStatusSnapshot>;
  start(): Promise<RagDatabaseStatusSnapshot>;
  restart(): Promise<RagDatabaseStatusSnapshot>;
  stop(): Promise<RagDatabaseStatusSnapshot>;
  testConnection(candidate?: RagDatabaseConfigUpdateRequest): Promise<RagStorageHealth>;
  updateConfiguration(request: RagDatabaseConfigUpdateRequest): Promise<RagDatabaseStatusSnapshot>;
}
```

### 5.3 `src/interfaces/rag/rag-extractor.interface.ts`

```typescript
import {
  RagCanonicalEdgeInput,
  RagCanonicalNodeInput,
  RagFileCategory
} from './rag-ontology.interface';

/** Input passed to a single-file extraction plugin (content is already anonymized). */
export interface RagFileExtractionContext {
  readonly repoRoot: string;
  readonly relPath: string;
  readonly anonymizedContent: string;
  readonly contentSha256: string;
}

/** Input passed to an optional cross-file / cross-language linking pass. */
export interface RagBatchLinkContext {
  readonly repoRoot: string;
  readonly changedRelPaths: readonly string[];
  readonly findNodeIdByQualifiedName: (qualifiedName: string) => Promise<string | null>;
}

/** Output contract returned by every pluggable extractor adapter. */
export interface RagExtractionResult {
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly fileCategory: RagFileCategory;
  readonly language: string;
  readonly nodes: readonly RagCanonicalNodeInput[];
  readonly edges: readonly RagCanonicalEdgeInput[];
  readonly warnings?: readonly string[];
}

/** Tool-agnostic extractor SPI enabling swappable parsers without DB or MCP changes. */
export interface IRagExtractorPlugin {
  readonly id: string;
  readonly version: string;
  readonly priority: number;
  supportsFile(relPath: string, extension: string): boolean;
  checkAvailability(): Promise<{ readonly isAvailable: boolean; readonly detail?: string }>;
  extractFile(context: RagFileExtractionContext): Promise<RagExtractionResult>;
  linkBatch?(context: RagBatchLinkContext): Promise<readonly RagCanonicalEdgeInput[]>;
}
```

### 5.4 `src/interfaces/rag/rag-query.interface.ts`

```typescript
import { RagConfidence, RagEdgeType, RagEntityType } from './rag-ontology.interface';

/** Commit-to-commit or Merkle fallback delta computed before incremental indexing. */
export interface GitWatermarkDelta {
  readonly repoId: string;
  readonly branchName: string;
  readonly fromCommitSha: string | null;
  readonly toCommitSha: string;
  readonly mode: 'full' | 'git_diff' | 'merkle_fallback';
  readonly addedPaths: readonly string[];
  readonly modifiedPaths: readonly string[];
  readonly deletedPaths: readonly string[];
  readonly renamedPaths: readonly { readonly from: string; readonly to: string; readonly similarity: number }[];
  readonly dirtyOverlayPaths: readonly string[];
}

/** Single DTO parameter for hybrid vector + BM25 + graph centrality search. */
export interface RagHybridSearchRequest {
  readonly repoId: string;
  readonly branchName?: string;
  readonly query: string;
  readonly entityTypes?: readonly RagEntityType[];
  readonly languages?: readonly string[];
  readonly minConfidence?: RagConfidence;
  readonly limit?: number;
  readonly maxTokens?: number;
  readonly shouldIncludeSemanticContext?: boolean;
}

/** Ranked search result item with transparent score breakdown. */
export interface RagSearchHit {
  readonly nodeId: string;
  readonly entityType: RagEntityType;
  readonly name: string;
  readonly qualifiedName: string;
  readonly language: string;
  readonly relPath?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly signature?: string;
  readonly confidence: RagConfidence;
  readonly scores: {
    readonly rrf: number;
    readonly vector: number;
    readonly bm25: number;
    readonly graphCentrality: number;
  };
  readonly semanticSummary?: string;
  readonly structuredContext?: Readonly<Record<string, unknown>>;
}

/** Single DTO parameter for deterministic multi-hop blast radius computation. */
export interface RagBlastRadiusRequest {
  readonly repoId: string;
  readonly branchName?: string;
  readonly seedQualifiedNames?: readonly string[];
  readonly gitDiffBaseRef?: string;
  readonly maxDepth?: number;
  readonly shouldIncludeTests?: boolean;
  readonly shouldIncludeCrossLanguage?: boolean;
  readonly maxTokens?: number;
}

export type RagImpactRisk = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

/** Blast radius response including Mermaid graph and affected tests. */
export interface RagBlastRadiusResult {
  readonly repoId: string;
  readonly branchName: string;
  readonly seeds: readonly {
    readonly nodeId: string;
    readonly qualifiedName: string;
    readonly entityType: RagEntityType;
    readonly relPath?: string;
  }[];
  readonly impactedNodes: readonly {
    readonly nodeId: string;
    readonly qualifiedName: string;
    readonly entityType: RagEntityType;
    readonly language: string;
    readonly relPath?: string;
    readonly startLine?: number;
    readonly hopDepth: number;
    readonly viaEdgeType: RagEdgeType | 'SEED';
    readonly minConfidence: RagConfidence;
    readonly riskScore: RagImpactRisk;
  }[];
  readonly affectedTests: readonly {
    readonly nodeId: string;
    readonly qualifiedName: string;
    readonly relPath: string;
    readonly hopDepth: number;
  }[];
  readonly mermaidDiagram: string;
  readonly isTruncated: boolean;
}

/** Installation Tower preflight floor diagnostic contract. */
export interface RagTowerFloorStatus {
  readonly floor: 1 | 2 | 3 | 4 | 5;
  readonly id: 'storage-postgres' | 'structural-extractors' | 'local-llm-ollama' | 'mcp-agent-wiring' | 'hooks-guardrails';
  readonly title: string;
  readonly status: 'ready' | 'warning' | 'missing' | 'running';
  readonly summary: string;
  readonly checks: readonly {
    readonly id: string;
    readonly label: string;
    readonly isOk: boolean;
    readonly versionOrDetail: string;
    readonly remediationActionId?: string;
    readonly remediationLabel?: string;
  }[];
}

/** Cytoscape.js-compatible node element projected from canonical `rag_nodes` (Future Epic 6). */
export interface RagCytoscapeNodeElement {
  readonly data: {
    readonly id: string;
    readonly label: string;
    readonly qualifiedName: string;
    readonly entityType: RagEntityType;
    readonly language: string;
    readonly concernGroup: 'code' | 'config' | 'doc' | 'diagram' | 'protocol' | 'test';
    readonly relPath?: string;
    readonly startLine?: number;
    readonly riskScore?: RagImpactRisk;
    readonly semanticSummary?: string;
  };
}

/** Cytoscape.js-compatible directed edge element projected from canonical `rag_edges` (Future Epic 6). */
export interface RagCytoscapeEdgeElement {
  readonly data: {
    readonly id: string;
    readonly source: string;
    readonly target: string;
    readonly edgeType: RagEdgeType;
    readonly confidence: RagConfidence;
  };
}

/** Tool-agnostic Graph RAG visualization payload consumed by Cytoscape.js or future graph renderers. */
export interface RagCytoscapeGraphPayload {
  readonly layoutHint: 'dagre' | 'fcose' | 'concentric';
  readonly isTruncated: boolean;
  readonly elements: {
    readonly nodes: readonly RagCytoscapeNodeElement[];
    readonly edges: readonly RagCytoscapeEdgeElement[];
  };
}
```

---

## 🔌 6. Exact MCP Server Contract (MCP `2026-07-28` + `2025-11-25` Compat)

### 6.1 Transport & Security Requirements
1. **Dual Transport (Decoupled Files):**
   - `rag-mcp-stdio.transport.ts`: Newline-delimited JSON-RPC 2.0 over `stdin`/`stdout` (logs strictly to `stderr`).
   - `rag-mcp-http.transport.ts`: Single endpoint `POST [http://127.0.0.1](http://127.0.0.1):<port>/mcp` returning `application/json` or request-scoped `text/event-stream` (`Accept: application/json, text/event-stream`).
2. **Mandatory Enterprise Security Gates:**
   - Bind HTTP strictly to `127.0.0.1` (never `0.0.0.0`).
   - Validate `Origin` header via `assertValidLocalOrigin()`; reject invalid origins with `HTTP 403 Forbidden`.
   - Require `Authorization: Bearer <ephemeral-workspace-token>` on localhost HTTP.
   - Stateless per-request handling supporting `2026-07-28` and `2025-11-25` with JSON Schema `2020-12`.
   - Read-only by default: `rag_trigger_incremental_sync` is disabled unless `filesExporter.rag.mcpAllowWriteTriggers === true`.

### 6.2 Canonical MCP Tool Catalog (9 Stable, Tool-Agnostic Tools)

```json
{
  "mcpServer": "vscode-file-exporter-rag",
  "protocolVersionsSupported": ["2026-07-28", "2025-11-25"],
  "tools": [
    {
      "name": "rag_check_freshness",
      "description": "Check repository index status, active PostgreSQL storage tier, last indexed Git commit SHA, commit drift behind HEAD, semantic enrichment queue depth, and parser coverage.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "repo_id": { "type": "string" },
          "branch":  { "type": "string" }
        }
      }
    },
    {
      "name": "rag_hybrid_search",
      "description": "Token-budgeted hybrid search combining PostgreSQL pgvector (halfvec HNSW), BM25 tsvector, and graph centrality (RRF). Returns compact symbol cards and Ollama semantic summaries without dumping full files.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "required": ["query"],
        "properties": {
          "query": { "type": "string", "minLength": 2 },
          "repo_id": { "type": "string" },
          "branch": { "type": "string" },
          "entity_types": { "type": "array", "items": { "type": "string" } },
          "languages": { "type": "array", "items": { "type": "string" } },
          "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 12 },
          "max_tokens": { "type": "integer", "minimum": 500, "maximum": 32000, "default": 4000 }
        }
      }
    },
    {
      "name": "rag_blast_radius",
      "description": "Compute deterministic multi-hop inbound/outbound impact (including cross-language API/Kafka/Config/SQL edges) for symbols OR directly from a Git diff range.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "seed_qualified_names": { "type": "array", "items": { "type": "string" } },
          "git_diff_base_ref": { "type": "string" },
          "max_depth": { "type": "integer", "minimum": 1, "maximum": 8, "default": 4 },
          "include_cross_language": { "type": "boolean", "default": true },
          "include_tests": { "type": "boolean", "default": true },
          "max_tokens": { "type": "integer", "minimum": 500, "maximum": 32000, "default": 4000 }
        }
      }
    },
    {
      "name": "rag_trace_call_path",
      "description": "Find shortest bounded dependency paths between two symbols, configs, docs, or services across the canonical graph.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "required": ["from_qualified_name", "to_qualified_name"],
        "properties": {
          "from_qualified_name": { "type": "string" },
          "to_qualified_name": { "type": "string" },
          "max_hops": { "type": "integer", "minimum": 1, "maximum": 10, "default": 6 }
        }
      }
    },
    {
      "name": "rag_get_semantic_context",
      "description": "Retrieve the local-LLM structured semantic context (intent, invariants, side effects, collaborators, config knobs, linked ADRs/diagrams) for any canonical entity.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "required": ["qualified_name"],
        "properties": {
          "qualified_name": { "type": "string" },
          "include_neighbors": { "type": "boolean", "default": true }
        }
      }
    },
    {
      "name": "rag_get_code_snippet",
      "description": "Fetch exact verbatim source lines (with file:start-end citations) for specific node_ids or qualified_names.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "required": ["targets"],
        "properties": {
          "targets": { "type": "array", "minItems": 1, "maxItems": 15, "items": { "type": "string" } },
          "context_lines": { "type": "integer", "minimum": 0, "maximum": 30, "default": 3 }
        }
      }
    },
    {
      "name": "rag_affected_tests",
      "description": "Return the minimal prioritized list of unit/integration tests covering symbols modified since a Git base ref or for specific symbol names.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "git_diff_base_ref": { "type": "string", "default": "HEAD~1" },
          "seed_qualified_names": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    {
      "name": "rag_query_arch_rules",
      "description": "Execute JQAssistant-parity architectural fitness rules (layer violations, circular dependencies, orphan configs, diagram drift) against PostgreSQL.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "rule_ids": { "type": "array", "items": { "type": "string" } },
          "severity_min": { "type": "string", "enum": ["info", "warning", "error", "blocker"], "default": "warning" }
        }
      }
    },
    {
      "name": "rag_trigger_incremental_sync",
      "description": "Run an incremental Git diff sync (last_indexed_sha..HEAD) to refresh structural nodes, edges, vectors, and queue changed AST bodies for Ollama enrichment.",
      "annotations": { "readOnlyHint": false, "destructiveHint": false },
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "include_dirty_overlay": { "type": "boolean", "default": false },
          "force_full": { "type": "boolean", "default": false }
        }
      }
    }
  ]
}
```

---

## 🤖 7. Local LLM (Ollama) Bottom-Up Semantic Context Schemas

Enrichment runs strictly **bottom-up** (`tier 1 → tier 2 → tier 3`) using Ollama structured JSON schemas (`format: schema`). Unchanged `ast_body_hash` symbols trigger **zero LLM calls**.

```yaml
# .rag/semantic-schemas.yaml (default enterprise schemas, user-overridable)
tiers:
  tier_1_leaf:
    method_or_function:
      fields:
        summary: "1 sentence explaining WHY this function exists and its domain intent"
        side_effects: "string[] (db_write, http_call, kafka_publish, fs_io, state_mutation, none)"
        invariants: "string[] (preconditions, auth checks, idempotency, locking)"
        error_modes: "string[] (exceptions thrown, fallback behavior)"
        domain_tags: "string[] (max 5 canonical lowercase tags)"
    config_key_or_file:
      fields:
        summary: "Role of this config/IaC block (build, runtime, routing, security, infra)"
        critical_knobs: "Array<{ key, impact, default_risk }>"
        referenced_symbols_or_services: "string[]"
    doc_section_or_mermaid:
      fields:
        summary: "Core decision, contract, or architecture flow described"
        rules_or_constraints: "string[]"
        referenced_symbols: "string[]"
        diagram_flows: "Array<{ from, to, label }> (for .mmd files)"

  tier_2_container:
    class_or_file:
      input_strategy: "Class/file header + imports + Tier-1 child summaries ONLY (never full body)"
      fields:
        summary: "Single Responsibility role of this class/module"
        architectural_layer: "controller | service | repository | domain | util | adapter | ui | infra | test"
        statefulness: "stateless | stateful | singleton"
        key_collaborators: "string[]"

  tier_3_package:
    package_or_module:
      input_strategy: "Public exports + Tier-2 summaries + inbound/outbound package edges"
      fields:
        bounded_context: "Domain boundary owned by this package"
        public_contract: "What external modules are allowed to depend on"
        coupling_risks: "string[]"
```

---

## 🗂️ 8. Modular Zero-God-Class File Map (`vscode-file-exporter`)

Every file below is sized to stay cleanly under the **300 LOC file / 220 LOC class / 45 LOC method** caps with strict Separation of Concerns:

```text
src/
├── interfaces/rag/                                  # Layer: Contracts Only (0 runtime code)
│   ├── index.ts                                     # Barrel re-exports
│   ├── rag-ontology.interface.ts                    # Nodes, edges, confidence, categories
│   ├── rag-storage.interface.ts                     # Storage/enrichment config, IRagStorageDriver
│   ├── rag-extractor.interface.ts                   # IRagExtractorPlugin SPI & batch link context
│   ├── rag-query.interface.ts                       # Search, blast radius, Git delta, Tower DTOs
│   └── rag-errors.ts                                # Typed domain error hierarchy (code + context)
│
├── services/rag/
│   ├── constants/
│   │   ├── rag-defaults.constants.ts                # Budgets, timeouts, model defaults, RRF K=60
│   │   └── rag-sql.constants.ts                     # Table names & parameterized query snippets
│   │
│   ├── utils/                                       # Layer 8: 100% Pure Functions (Zero I/O, Zero vscode)
│   │   ├── rag-identifier.util.ts                   # Deterministic SHA-256 repo/file/node/edge IDs
│   │   ├── rag-code-tokenizer.util.ts               # camelCase / snake_case lexical token splitter
│   │   ├── rag-token-budget.util.ts                 # Progressive disclosure token estimator & trimmer
│   │   ├── rag-rrf-scorer.util.ts                   # Reciprocal Rank Fusion + risk classification
│   │   ├── rag-mermaid-builder.util.ts              # Deterministic Mermaid graph LR serializer
│   │   ├── rag-cytoscape-builder.util.ts            # [FUTURE Epic 6] Canonical -> Cytoscape JSON projection
│   │   ├── rag-git-diff-parser.util.ts              # NUL-delimited `git diff --name-status -z` parser
│   │   └── rag-resource-guard.util.ts               # CPU/RAM threshold evaluator
│   │
│   ├── storage/
│   │   ├── migrations/
│   │   │   └── 001_init_canonical_rag.sql           # Portable PG DDL + CTE blast radius function
│   │   ├── drivers/                                 # Layer 7: Connection & Transaction Transport Only
│   │   │   ├── pglite.driver.ts                     # Tier 0 embedded PGlite + pgvector
│   │   │   ├── postgres-pool.driver.ts              # Tier 1/2 node-postgres Pool + TLS
│   │   │   ├── rag-storage.factory.ts               # Driver selection factory
│   │   │   └── rag-migration.runner.ts              # Transactional idempotent SQL migration runner
│   │   ├── lifecycle/                               # Layer 4/7: Tier-Aware DB Lifecycle & Config Controllers
│   │   │   ├── rag-database-lifecycle.service.ts    # Facade: Start / Restart / Stop / Test / Config update
│   │   │   ├── pglite-lifecycle.controller.ts       # Tier 0 PGlite open/close/restart & data dir migration
│   │   │   ├── docker-postgres-lifecycle.controller.ts # Tier 1 Docker PG up/restart/stop & bind volume/creds
│   │   │   └── enterprise-postgres-lifecycle.controller.ts # Tier 2 Pool connect/drain/reconnect & TLS probe
│   │   ├── mappers/
│   │   │   └── rag-row.mapper.ts                    # Pure SQL row -> Domain DTO mappers
│   │   └── repositories/                            # Layer 6: Single-Aggregate SQL Only (Zero vscode)
│   │       ├── rag-watermark.repository.ts          # rag_repositories & rag_sync_watermarks CRUD
│   │       ├── rag-graph.repository.ts              # Transactional file/node/edge upsert, rename, delete
│   │       ├── rag-search.repository.ts             # Hybrid halfvec HNSW + tsvector RRF search
│   │       ├── rag-blast-radius.repository.ts       # Recursive CTE blast radius + affected tests
│   │       └── rag-enrichment-queue.repository.ts   # Bottom-up Ollama queue + semantic context store
│   │
│   ├── git/
│   │   └── rag-git-watermark.service.ts             # Commit ancestry check + Git diff + Merkle fallback
│   │
│   ├── extractors/                                  # Layer 5: Swappable Tool-Agnostic Plugins
│   │   ├── extractor-registry.service.ts            # Priority dispatch + graceful degradation
│   │   ├── ast-code.extractor.ts                    # codebase-memory-mcp / Tree-sitter adapter
│   │   ├── config-iac.extractor.ts                  # YAML/JSON/XML/pom.xml/TOML/K8s/Terraform parser
│   │   ├── doc-mermaid.extractor.ts                 # Markdown/ADR/Mermaid (.mmd) parser + link resolver
│   │   └── cross-lang-bridge.extractor.ts           # OpenAPI<->TS, Kafka topics, Config<->Code, SQL linker
│   │
│   ├── enrichment/                                  # Layer 4: Security Gate, Embeddings & Ollama Worker
│   │   ├── pre-ingestion-anonymizer.service.ts      # .ragignore + Export Tab regex redaction gate
│   │   ├── rag-embedding.service.ts                 # Batched Ollama /api/embed & OpenAI-compat client
│   │   ├── rag-semantic-prompt.builder.ts           # Tier 1/2/3 structured JSON prompt templates
│   │   └── rag-semantic-worker.service.ts           # Resource-guarded bottom-up Ollama worker
│   │
│   ├── governance/
│   │   ├── rag-arch-rules.loader.ts                 # Parses & validates .rag/arch-rules.yaml
│   │   └── rag-arch-rules.service.ts                # Executes read-only SQL fitness checks (JQAssistant parity)
│   │
│   ├── tower/
│   │   ├── rag-tower-probes.service.ts              # 5-Floor diagnostic probes (Storage/Extractors/Ollama/MCP/Hooks)
│   │   └── rag-tower-remediator.service.ts          # 1-click self-healing install/init actions
│   │
│   ├── rag-sync-orchestrator.service.ts             # Coordinates Delta -> Anonymizer -> Extractors -> Upsert -> Queue
│   └── rag-query-facade.service.ts                  # Unified read facade for UI Console & MCP Dispatcher
│
├── mcp/                                             # Layer 3: Unified MCP Server (Zero vscode)
│   ├── contracts/
│   │   └── rag-mcp-tools.catalog.ts                 # JSON Schema 2020-12 tool definitions
│   ├── transports/
│   │   ├── rag-mcp-http.transport.ts                # Streamable HTTP (127.0.0.1, Origin 403, Bearer)
│   │   └── rag-mcp-stdio.transport.ts               # stdio JSON-RPC 2.0 + PGlite HTTP proxy bridge
│   ├── rag-mcp-tool.dispatcher.ts                   # Validates args -> invokes RagQueryFacadeService -> telemetry
│   └── rag-mcp-stdio-entry.ts                       # Standalone CLI/MCP bundle entrypoint
│
├── handlers/                                        # Layer 2: Thin VS Code Host Adapters
│   ├── rag.handler.ts                               # Routes `rag*` IPC messages to application services
│   ├── rag-mcp-config-writer.service.ts             # Writes .vscode/mcp.json & AGENTS.md via Diff Editor
│   └── message.router.ts                            # [MOD] Delegates `rag*` messages to RagHandler
│
├── views/
│   └── rag-status-bar.manager.ts                    # Native VS Code Status Bar commit drift indicator
│
└── webview/                                         # Layer 1: Presentation Components (SRP)
    ├── webview.template.html                        # [MOD] Include rag-tab.html
    ├── components/webview/header-bar.html           # [MOD] Add `RAG` main tab after `AI Chat`
    ├── components/webview/rag-tab/
    │   └── rag-tab.html                             # Sub-tabs: Dashboard | Installation Tower | Query Console
    ├── components/rag-tab/
    │   ├── rag-tab.controller.js                    # Sub-tab navigation & IPC binding
    │   ├── rag-dashboard.component.js               # KPIs, DB Lifecycle Control Strip, Commit Delta, Sync
    │   ├── rag-tower.component.js                   # 5-Floor Installation Tower view
    │   ├── rag-db-manager.component.js              # Shared DB Manager widget (Start/Restart/Stop/Data Dir/Creds)
    │   ├── rag-console.component.js                 # Split-pane Hybrid/Blast/Rules/MCP Console
    │   ├── rag-graph-canvas.component.js            # [FUTURE Epic 6] Interactive Cytoscape.js Graph RAG canvas
    │   └── rag-graph-styles.constants.js            # [FUTURE Epic 6] Concern-based Cytoscape node/edge palette
    └── components/webview/ai-chat-tab/blocks/
        └── references-tab.html                      # [MOD] Collapsible "RAG Subgraph" card
```

---

## 🚀 9. Epics, Stories & LLM-Ready Implementation Tasks

> **Universal Definition of Done (Applies to EVERY Story Below):**
> 1. Every created/modified `.ts` file strictly obeys Section 3 budgets (`file ≤ 300 LOC`, `class ≤ 220 LOC`, `method ≤ 45 LOC`, `params ≤ 3`, `complexity ≤ 10`, `max-depth ≤ 3`, `1 public class/file`).
> 2. Zero `import * as vscode` inside `src/services/rag/**` and `src/mcp/**`.
> 3. All public interfaces, classes, and methods have concise TSDoc comments and self-describing names; zero `any` types and zero magic numbers.
> 4. `npm run compile`, ESLint (with Section 3 overrides), and all new + existing unit tests pass with exit code `0`.

---

### EPIC 1: PostgreSQL Canonical Foundation, Quality Gates & Dual-Tier Storage Engine
**Goal:** Establish the ESLint/SoC guardrails, modular TypeScript contracts, portable PostgreSQL DDL, dual-tier `PGlite` + `pg.Pool` drivers, and single-responsibility repositories with full PGlite unit tests.

#### Story 1.1: Enterprise ESLint Guardrails, Modular RAG Contracts & Configuration Schema
- **Dedicated Files to Create/Modify:**
  - `.eslintrc.json` (or `eslint.config.mjs`) — add Section 3.4 scoped quality gates & `no-restricted-imports` for `vscode`.
  - `src/interfaces/rag/rag-ontology.interface.ts` (create)
  - `src/interfaces/rag/rag-storage.interface.ts` (create)
  - `src/interfaces/rag/rag-extractor.interface.ts` (create)
  - `src/interfaces/rag/rag-query.interface.ts` (create)
  - `src/interfaces/rag/rag-errors.ts` (create)
  - `src/interfaces/rag/index.ts` (create)
  - `src/services/rag/constants/rag-defaults.constants.ts` (create)
  - `package.json` (update: add `filesExporter.rag.*` settings + deps `@electric-sql/pglite`, `@electric-sql/pglite-pgvector`, `pg`, `@types/pg`)
  - `src/services/config.service.ts` (update: add `getRagStorageConfig()` and `getRagEnrichmentConfig()` — ≤ 30 LOC each)
- **Tasks:**
  1. Configure ESLint overrides from Section 3.4 so every subsequent story is automatically checked against LOC/param/complexity/layering rules.
  2. Create the five modular interface/error files from Section 5 with TSDoc comments and `readonly` DTO fields, including `IRagDatabaseLifecycleService`, `RagDatabaseStatusSnapshot`, and `RagDatabaseConfigUpdateRequest`.
  3. Centralize all defaults (HNSW params, RRF `k = 60`, timeouts, default Ollama models, resource limits) in `rag-defaults.constants.ts` using `as const`.
  4. Add `filesExporter.rag.*` settings to `package.json` (storage tier, PGlite/Docker data locations, host, port, database name, username, SSL mode, Docker container/image, enrichment & MCP settings) and typed getters to `ConfigService` (passwords and connection strings resolved exclusively via `ProviderSecretsService` / VS Code `SecretStorage`, never plaintext in `settings.json`).
- **Verification:** `npm run compile && npm run lint` passes with 0 errors and 0 warnings.

#### Story 1.2: Canonical PostgreSQL Migration DDL, Dual-Tier Drivers & Pure Utils
- **Dedicated Files to Create:**
  - `src/services/rag/storage/migrations/001_init_canonical_rag.sql`
  - `src/services/rag/utils/rag-identifier.util.ts` (pure SHA-256 deterministic IDs)
  - `src/services/rag/utils/rag-code-tokenizer.util.ts` (pure `camelCase`/`snake_case` splitter)
  - `src/services/rag/storage/drivers/pglite.driver.ts` (1 class, ≤ 180 LOC)
  - `src/services/rag/storage/drivers/postgres-pool.driver.ts` (1 class, ≤ 180 LOC)
  - `src/services/rag/storage/drivers/rag-storage.factory.ts` (1 factory function/class, ≤ 80 LOC)
  - `src/services/rag/storage/drivers/rag-migration.runner.ts` (1 class, ≤ 140 LOC)
  - `src/services/rag/storage/drivers/pglite.driver.spec.ts`
- **Tasks:**
  1. Add `001_init_canonical_rag.sql` (exact DDL from Section 4).
  2. Implement `PGliteDriver` (`@electric-sql/pglite` + `vector` extension) and `PostgresPoolDriver` (`pg.Pool` + TLS + 5s connect timeout), both implementing `IRagStorageDriver`.
  3. Implement `RagMigrationRunner` maintaining `rag_schema_migrations` and applying SQL migrations transactionally and idempotently.
  4. Verify `webpack.config.js` copies PGlite `.wasm`/`.data` assets and externalizes optional `pg-native`.
- **Verification:** `pglite.driver.spec.ts` boots PGlite in-memory, runs migrations twice cleanly, validates `healthCheck().hasPgvector === true`, and confirms all ESLint gates pass.

#### Story 1.3: Dedicated Single-Aggregate Repositories, Mappers & Pure Scoring Utils
- **Dedicated Files to Create:**
  - `src/services/rag/constants/rag-sql.constants.ts`
  - `src/services/rag/utils/rag-token-budget.util.ts` (token estimator & progressive disclosure trimmer)
  - `src/services/rag/utils/rag-rrf-scorer.util.ts` (RRF score fusion & risk level classifier)
  - `src/services/rag/utils/rag-mermaid-builder.util.ts` (cycle-safe Mermaid `graph LR` builder)
  - `src/services/rag/storage/mappers/rag-row.mapper.ts` (DB row → DTO mappers)
  - `src/services/rag/storage/repositories/rag-watermark.repository.ts`
  - `src/services/rag/storage/repositories/rag-graph.repository.ts`
  - `src/services/rag/storage/repositories/rag-search.repository.ts`
  - `src/services/rag/storage/repositories/rag-blast-radius.repository.ts`
  - `src/services/rag/storage/repositories/rag-repositories.spec.ts`
- **Tasks:**
  1. Keep each repository strictly scoped to one aggregate (≤ 220 LOC/class, ≤ 45 LOC/method, ≤ 3 params using DTO inputs).
  2. `RagGraphRepository.upsertFileExtraction(request)`: transactionally updates `rag_files`, `rag_nodes`, and `rag_edges` while preserving `rag_semantic_contexts` wherever `ast_body_hash` is unchanged; supports `renameFileInPlace(request)` with zero LLM churn.
  3. `RagSearchRepository.executeHybridSearch(request)`: runs `SET LOCAL hnsw.iterative_scan = strict_order;` + `halfvec` cosine search + `ts_rank_cd` BM25 + degree centrality, delegates fusion to `rag-rrf-scorer.util.ts` and truncation to `rag-token-budget.util.ts`.
  4. `RagBlastRadiusRepository.computeBlastRadius(request)`: invokes `rag_compute_blast_radius(...)`, computes risk badges, separates affected tests, and builds Mermaid output via `rag-mermaid-builder.util.ts`.
- **Verification:** `rag-repositories.spec.ts` validates 3-hop cross-language blast radius, cycle immunity (`A→B→A`), rename preservation, and token-budgeted RRF ranking against live PGlite.

#### Story 1.4: Tier-Aware Database Lifecycle & Configuration Management Service
- **Dedicated Files to Create:**
  - `src/services/rag/storage/lifecycle/pglite-lifecycle.controller.ts` (1 class, ≤ 180 LOC)
  - `src/services/rag/storage/lifecycle/docker-postgres-lifecycle.controller.ts` (1 class, ≤ 200 LOC)
  - `src/services/rag/storage/lifecycle/enterprise-postgres-lifecycle.controller.ts` (1 class, ≤ 150 LOC)
  - `src/services/rag/storage/lifecycle/rag-database-lifecycle.service.ts` (1 facade class, ≤ 180 LOC)
  - `src/services/rag/storage/lifecycle/rag-database-lifecycle.spec.ts`
- **Tasks:**
  1. Implement `RagDatabaseLifecycleService` coordinating safe **Start / Restart / Stop** transitions across all three tiers while gracefully pausing `RagSemanticWorkerService` and draining MCP requests before Stop/Restart.
  2. **Tier 0 (`PGliteLifecycleController`):** Open/close/reopen PGlite cleanly, validate or migrate `pgliteDataDir` (`keep` | `initialize-fresh` | `copy-existing` only when stopped), and report real disk usage.
  3. **Tier 1 (`DockerPostgresLifecycleController`):** Generate/update `.rag/docker-compose.rag.yml` mounting user-defined `localPgDataDir`, configure `POSTGRES_DB`, `POSTGRES_USER`, port mapping (`127.0.0.1:<port>:5432`), and run `docker compose up -d` / `restart` / `stop` with readiness polling. Pass `POSTGRES_PASSWORD` via ephemeral `0600` secret env file (auto-added to `.gitignore`, never logged or saved in `settings.json`).
  4. **Tier 2 (`EnterprisePostgresLifecycleController`):** Manage `pg.Pool` connect/reconnect/drain with TLS verification and permission probes (`SELECT`, `CREATE TEMP`, `pgvector`); `Stop` safely drains local connections without ever attempting to stop a shared enterprise server.
  5. Inject secret storage (`ISecretStoreAdapter`) and settings persistence callbacks so `storage/lifecycle/**` remains 100% free of `vscode` imports.
- **Verification:** Unit tests validate PGlite Start → Stop → Data-Location change → Restart cycle, mocked Docker CLI command generation + password redaction in logs, and Enterprise pool drain/reconnect.

---

### EPIC 2: `git diff` Commit-Watermark Engine & Pluggable Multi-Tool Extractors
**Goal:** Deliver incremental commit-to-commit syncing (with Merkle fallback), pre-ingestion anonymization, and four swappable tool-agnostic extractors.

#### Story 2.1: Git Commit-Watermark Delta Service & Pure Diff Parser
- **Dedicated Files to Create:**
  - `src/services/rag/utils/rag-git-diff-parser.util.ts` (pure NUL-delimited parser handling `A`/`M`/`D`/`R`/`C` & spaces)
  - `src/services/rag/git/rag-git-watermark.service.ts` (commit ancestry check, `git diff`, SHA-256 Merkle fallback)
  - `src/services/rag/git/rag-git-watermark.service.spec.ts`
- **Tasks:**
  1. Implement `computeDelta(request)` checking `git merge-base --is-ancestor <last_sha> HEAD`.
  2. On linear history: parse `git diff --name-status -M -C -z <last_sha>..HEAD` via pure `parseGitNameStatusZ()`.
  3. On rebase/force-push/shallow clone: compute workspace file SHA-256 hashes and diff against `rag_files` (`mode: 'merkle_fallback'`).
- **Verification:** Temp Git repo test validates add/modify/rename/delete commits AND interactive rebase fallback.

#### Story 2.2: Pre-Ingestion Anonymization & `.ragignore` Security Gate
- **Dedicated Files to Create:**
  - `src/services/rag/enrichment/pre-ingestion-anonymizer.service.ts`
  - `src/services/rag/enrichment/pre-ingestion-anonymizer.service.spec.ts`
- **Tasks:**
  1. Enforce `.ragignore`, `.gitignore`, `.copilotignore`, and Export Tab exclusion filters.
  2. Apply Export Tab regex anonymization rules in memory before any extractor, embedding call, or Ollama prompt sees the text; return `{ anonymizedContent, wasAnonymized, redactionCount }`.
- **Verification:** Test confirms synthetic AWS keys/JWTs are redacted before reaching mock extractors.

#### Story 2.3: Extractor Registry & Core Extractors (AST Code, Config/IaC, Docs/Mermaid)
- **Dedicated Files to Create:**
  - `src/services/rag/extractors/extractor-registry.service.ts`
  - `src/services/rag/extractors/ast-code.extractor.ts`
  - `src/services/rag/extractors/config-iac.extractor.ts`
  - `src/services/rag/extractors/doc-mermaid.extractor.ts`
  - `src/services/rag/extractors/extractors.spec.ts`
- **Tasks:**
  1. Implement `ExtractorRegistryService` routing each file to priority-ordered `IRagExtractorPlugin` adapters with graceful degradation if external binary (`codebase-memory-mcp`) is absent.
  2. Implement `AstCodeExtractor` emitting `package`, `class`, `interface`, `method`, `function`, `test_case`, edges, and whitespace/comment-stripped `astBodyHash`.
  3. Implement `ConfigIacExtractor` parsing JSON, YAML/YML, XML (`pom.xml`), TOML, `.env.example`, Dockerfile, K8s/Helm, and Terraform into `config_file`, `config_key`, and `iac_resource`.
  4. Implement `DocMermaidExtractor` parsing Markdown/ADR headings (`doc_section`) and `.mmd` diagrams (`diagram_node`) with resolved `DOCUMENTS`/`MENTIONS` links.
- **Verification:** Polyglot fixture suite (TS, Java, YAML, `pom.xml`, Markdown, `.mmd`) validates all extracted nodes/edges and passes ESLint caps.

#### Story 2.4: Cross-Language Protocol Bridge Extractor (Blast Radius Multiplier)
- **Dedicated Files to Create:**
  - `src/services/rag/extractors/cross-lang-bridge.extractor.ts`
  - `src/services/rag/extractors/cross-lang-bridge.extractor.spec.ts`
- **Tasks:**
  1. Implement `linkBatch(context)` emitting cross-boundary edges via dedicated private helper methods (each ≤ 35 LOC):
     - `linkHttpEndpoints()` (OpenAPI / `@GetMapping` / Express ↔ TS `fetch`/`axios` → `CALLS_REMOTE`).
     - `linkEventTopics()` (Kafka `@KafkaListener` / producers / YAML topics → `PRODUCES_EVENT`/`CONSUMES_EVENT`).
     - `linkConfigReferences()` (`process.env`, `@Value`, `os.getenv` ↔ `config_key` → `READS_CONFIG`).
     - `linkDatabaseTables()` (SQL migrations ↔ ORM repositories → `READS_TABLE`/`WRITES_TABLE`).
- **Verification:** End-to-end blast radius test traces a YAML Kafka topic change → Java producer → Python consumer → consumer test.

---

### EPIC 3: Local LLM (Ollama) Bottom-Up Semantic Enrichment & Vector Pipeline
**Goal:** Incrementally enrich only AST-modified symbols via local Ollama with strict OS resource protection, batched embeddings, and auto-unload.

#### Story 3.1: Batched Local Embedding Service & Enrichment Queue Repository
- **Dedicated Files to Create:**
  - `src/services/rag/storage/repositories/rag-enrichment-queue.repository.ts`
  - `src/services/rag/enrichment/rag-embedding.service.ts`
  - `src/services/rag/enrichment/rag-embedding.service.spec.ts`
- **Tasks:**
  1. Implement `RagEnrichmentQueueRepository` with atomic job claiming (`SKIP LOCKED` on PG / transactional claim on PGlite) ordered by `tier ASC, priority DESC`.
  2. Implement `RagEmbeddingService` supporting Ollama `/api/embed` batches and OpenAI-compatible `/v1/embeddings` with `content_hash` deduplication and dimension validation.
- **Verification:** Mocked HTTP tests verify batching, exponential retry, dimension mismatch error (`RagEnrichmentError`), and zero re-embedding on unchanged content.

#### Story 3.2: Resource-Guarded Bottom-Up Ollama Worker & Sync Orchestrator
- **Dedicated Files to Create:**
  - `src/services/rag/utils/rag-resource-guard.util.ts`
  - `src/services/rag/enrichment/rag-semantic-prompt.builder.ts`
  - `src/services/rag/enrichment/rag-semantic-worker.service.ts`
  - `src/services/rag/rag-sync-orchestrator.service.ts`
  - `src/services/rag/rag-sync-orchestrator.spec.ts`
- **Tasks:**
  1. Separate prompt/JSON-schema construction into pure `rag-semantic-prompt.builder.ts` (Tier 1 leaves, Tier 2 classes/files, Tier 3 packages).
  2. Implement `RagSemanticWorkerService` checking `evaluateSystemResources()` before every batch, pausing automatically when RAM `< 2 GB` or CPU `> 50%`, and triggering `onQueueDrain` (`OllamaProvider.disconnect()` / `keep_alive: 0`).
  3. Implement `RagSyncOrchestratorService` orchestrating: `GitDelta → Anonymizer → Extractors → Structural DB Upsert + Watermark Commit (<1s ready) → Async Embeddings + Ollama Enrichment`.
- **Verification:** Test modifies 1 method in a 10-method file and asserts exactly 1 Tier-1 + 1 Tier-2 rollup job are enqueued.

---

### EPIC 4: Unified Enterprise MCP Server & JQAssistant-Parity Governance
**Goal:** Expose the canonical PostgreSQL RAG database through one standards-compliant MCP server (`stdio` + `Streamable HTTP`) and declarative SQL architecture rules.

#### Story 4.1: Unified Query Facade, MCP Dispatcher & Dual Transports
- **Dedicated Files to Create:**
  - `src/services/rag/rag-query-facade.service.ts`
  - `src/mcp/contracts/rag-mcp-tools.catalog.ts`
  - `src/mcp/rag-mcp-tool.dispatcher.ts`
  - `src/mcp/transports/rag-mcp-http.transport.ts`
  - `src/mcp/transports/rag-mcp-stdio.transport.ts`
  - `src/mcp/rag-mcp-stdio-entry.ts`
  - `src/mcp/rag-mcp-server.spec.ts`
- **Tasks:**
  1. Keep each transport file strictly focused on wire protocol and security (`Origin` validation returning `403`, `127.0.0.1` bind, Bearer token auth).
  2. Delegate all 9 canonical MCP tools through `RagMcpToolDispatcher` → `RagQueryFacadeService`, logging non-content telemetry into `rag_query_telemetry`.
  3. Ensure `stdio` mode proxies cleanly to the Extension Host's `Streamable HTTP` endpoint when `tier === 'pglite'`, eliminating dual-process file locks.
- **Verification:** Protocol tests validate `tools/list`, `tools/call`, invalid `Origin` (`403`), and `max_tokens` truncation across both transports.

#### Story 4.2: JQAssistant-Parity Arch Rules Engine & Agent Config Diff Writer
- **Dedicated Files to Create:**
  - `src/services/rag/governance/rag-arch-rules.loader.ts`
  - `src/services/rag/governance/rag-arch-rules.service.ts`
  - `src/handlers/rag-mcp-config-writer.service.ts`
  - `src/services/rag/governance/rag-arch-rules.spec.ts`
- **Tasks:**
  1. Ship 6 starter rules in `.rag/arch-rules.yaml`: cyclic package dependencies, controller-to-repository bypass, orphan config keys, untested high-fan-in methods, Mermaid diagram drift, and **self-dogfooded `vscode` import isolation check** (`src/services/rag/**` must never import `vscode`).
  2. Implement `RagMcpConfigWriterService` generating `.vscode/mcp.json`, `.mcp.json`, and `AGENTS.md` graph-first triggers previewed via `AiChatYamlDiffService`.
- **Verification:** Test verifies cyclic dependency and forbidden `vscode` import rules trigger expected `rag_arch_violations` rows.

---

### EPIC 5: VS Code Extension UI — RAG Main Tab, Installation Tower, Query Console & AI Chat Bridge
**Goal:** Deliver the Hybrid Control Plane inside `vscode-file-exporter` using modular Webview components, thin IPC handlers, Status Bar integration, and cross-tab bridges.

#### Story 5.1: 5-Floor Installation Tower Services, Thin `RagHandler` & Status Bar
- **Dedicated Files to Create/Modify:**
  - `src/services/rag/tower/rag-tower-probes.service.ts`
  - `src/services/rag/tower/rag-tower-remediator.service.ts`
  - `src/handlers/rag.handler.ts` (thin switchboard: ≤ 15 LOC per case)
  - `src/handlers/message.router.ts` (update: delegate `rag*` messages)
  - `src/views/rag-status-bar.manager.ts`
  - `src/extension.ts` (update: wire Status Bar + Explorer/Editor commands `files-exporter.ragBlastRadius`, `files-exporter.ragExplainSymbol`)
- **Tasks:**
  1. Implement the 5-Floor probes (`Storage PG`, `Extractors`, `Local LLM Ollama`, `MCP & Agents`, `Hooks & Security`) and 1-click remediations (init PGlite / generate `docker-compose.rag.yml`, install `codebase-memory-mcp`, `ollama pull`, Diff-previewed agent wiring, resource-guarded Git hooks).
  2. Wire thin `RagHandler` IPC routes for database management (`ragDbGetStatus`, `ragDbStart`, `ragDbRestart`, `ragDbStop`, `ragDbTestConnection`, `ragDbSaveConfig`, `ragDbBrowseDataDir`, `ragDbClearSecret`) delegating directly to `RagDatabaseLifecycleService` and `ProviderSecretsService`.
  3. Wire `RagStatusBarManager` showing live database runtime state and commit drift (`$(database) RAG: Running • Synced` / `RAG: Stopped` / `+3 commits behind`).
- **Verification:** Extension activates cleanly, all `rag*` and `ragDb*` IPC commands pass handler unit tests, ESLint caps pass.

#### Story 5.2: Modular RAG Main Tab UI (Dashboard, Installation Tower & Query Console)
- **Dedicated Files to Create/Modify:**
  - `src/webview/components/webview/header-bar.html` (add `RAG` tab after `AI Chat`)
  - `src/webview/webview.template.html` (include `rag-tab.html`)
  - `src/webview/components/webview/rag-tab/rag-tab.html`
  - `src/webview/components/rag-tab/rag-tab.controller.js`
  - `src/webview/components/rag-tab/rag-dashboard.component.js`
  - `src/webview/components/rag-tab/rag-tower.component.js`
  - `src/webview/components/rag-tab/rag-db-manager.component.js`
  - `src/webview/components/rag-tab/rag-console.component.js`
  - `src/webview/js/core/initialization.manager.js` (register `ragTabController`)
- **Tasks:**
  1. Keep each Webview component strictly isolated (≤ 300 LOC/file, ≤ 45 LOC/method) using existing VS Code CSS tokens (`Calm`, `Pastel`, `Classic` theme parity).
  2. Implement reusable `rag-db-manager.component.js` supporting: live runtime state pill (`Running` / `Stopped` / `Starting` / `Error`), `[▶ Start]` `[↻ Restart]` `[⏹ Stop]` lifecycle actions, Storage Tier switcher (`PGlite` | `Local Docker PG` | `Enterprise PG`), Data Location input + native VS Code Folder Browse button (with `Keep` | `Initialize Fresh` | `Copy Existing` selector), Host, Port, Database Name, Username, masked Password input (with `Stored in SecretStorage` badge + Clear button), SSL Mode, `[Test Connection]`, and `[Save & Apply]`.
  3. Implement **Dashboard & Sync sub-tab**: 5 KPI cards, embedded compact **Database Runtime Control Strip** (`Start` / `Restart` / `Stop` / `Configure DB` drawer), Commit Delta Preview, and Sync/Pause/Arch-Rules actions.
  4. Implement **5-Floor Installation Tower sub-tab**: vertical status stack embedding the full **Database Management & Configuration Panel** in Floor 1 (`Storage — PostgreSQL`), plus expandable checks and 1-click remediation buttons for Floors 2–5.
  5. Implement **Split-Pane Query Console**: (`Hybrid Search` | `Blast Radius` | `Arch Rules` | `MCP Tool Tester`), clickable `file:line` editor jumps, Ollama Semantic Card, Mermaid preview, and `+ Attach Subgraph to AI Chat`.
- **Verification:** Extension Development Host renders all 3 sub-tabs across light/dark/Pastel themes with zero console errors, and allows starting, restarting, stopping, relocating data, and securely updating DB credentials from both Dashboard and Installation Tower Floor 1.

#### Story 5.3: Cross-Tab Synergy (`AI Chat → References` & `Export` Anonymizer Bridge)
- **Dedicated Files to Modify:**
  - `src/webview/components/webview/ai-chat-tab/blocks/references-tab.html`
  - `src/webview/components/ai-chat-tab/` (wire RAG subgraph chips & Pre-flight Context Budget update)
  - `src/handlers/ai-chat.handler.ts` (inject attached RAG subgraph into `ReferenceInjectionService`)
- **Tasks:**
  1. Add collapsible **RAG Context Subgraph** card inside `AI Chat → References`.
  2. Feed RAG token counts into the existing **Pre-flight Context Budget** progress bar.
  3. Add **"Sync Filters & Anonymization to RAG"** bridge button in the Export tab.
- **Verification:** Clicking `+ Attach Subgraph to AI Chat` from the RAG Console updates References, recalculates the token budget bar, and injects cited context cleanly into assembled prompts.

---

### EPIC 6 (Future Evolution): Interactive Graph RAG Exploration with Cytoscape.js
**Goal:** Add an optional, zero-coupling interactive Graph RAG canvas powered by Cytoscape.js on top of the canonical PostgreSQL graph, enabling visual blast-radius exploration, community inspection, and interactive subgraph selection for `AI Chat` and MCP debugging.

#### Story 6.1: Pure Cytoscape Graph Projection Builder & Subgraph Query Endpoint
- **Dedicated Files to Create/Modify:**
  - `src/services/rag/utils/rag-cytoscape-builder.util.ts` (create — pure projection from canonical nodes/edges + blast radius to `RagCytoscapeGraphPayload`)
  - `src/services/rag/utils/rag-cytoscape-builder.util.spec.ts` (create)
  - `src/services/rag/rag-query-facade.service.ts` (update — expose `getCytoscapeSubgraph(request)` with strict `maxNodes <= 250` cap)
  - `src/handlers/rag.handler.ts` (update — route `ragLoadGraphSubgraph` and `ragExpandGraphNode` IPC commands)
- **Tasks:**
  1. Implement `buildCytoscapePayload(request)` mapping `entityType` to color-coded concern groups (`code`, `config`, `doc`, `diagram`, `protocol`, `test`) and annotating risk levels (`LOW`..`CRITICAL`) and confidence (`EXTRACTED`..`LLM_INFERRED`).
  2. Enforce progressive graph disclosure (`maxNodes` default 150, hard cap 250) with deterministic `layoutHint` selection (`dagre` for blast radius/call paths, `fcose` for module clusters, `concentric` for single-symbol neighborhoods).
  3. Support incremental 1-hop neighbor expansion (`ragExpandGraphNode`) without reloading the full graph.
- **Verification:** Unit tests validate deterministic Cytoscape JSON schema, cycle safety, concern-group classification, and truncation flag when node count exceeds cap.

#### Story 6.2: Interactive Cytoscape.js Graph Canvas Webview & AI Chat Subgraph Bridge
- **Dedicated Files to Create/Modify:**
  - `src/webview/components/rag-tab/rag-graph-styles.constants.js` (create — concern-colored Cytoscape stylesheet + legend tokens matching VS Code Calm/Pastel/Classic themes)
  - `src/webview/components/rag-tab/rag-graph-canvas.component.js` (create — pan/zoom canvas, double-click neighbor expansion, lasso/multi-node selection, ≤ 280 LOC)
  - `src/webview/components/rag-tab/rag-console.component.js` (update — add toggle between `Mermaid Preview` and `Interactive Cytoscape Graph` inside Query Console right pane)
- **Tasks:**
  1. Bundle Cytoscape.js locally inside the Webview assets (zero CDN/external network requests, strict CSP nonce compliance).
  2. Render an always-visible compact **Concern Color Legend** overlay (Code, Config/IaC, Docs/Mermaid, Cross-Language Protocol, Tests, Arch Violations) with click-to-filter toggles.
  3. Wire node click → side inspector displaying the Ollama Semantic Card + clickable `file:line` VS Code editor jump.
  4. Wire multi-node / subgraph selection → **`+ Attach Selected Subgraph to AI Chat`** button feeding token-budgeted context directly into `AI Chat → References`.
- **Verification:** Extension Development Host renders a 100-node cross-language blast radius graph at 60 FPS with zero CSP violations, interactive node expansion, concern filtering, and working AI Chat attachment.

---

## 🏁 10. Launch Preparation — Ready to Start Epic 1

### 10.1 Pre-Launch Checklist
- [ ] Create branch from `main`: `git checkout -b feat/rag-postgres-epic-1`
- [ ] Verify baseline build and tests pass: `npm run compile && npm test`
- [ ] Inspect `package.json`, `webpack.config.js`, `.eslintrc*`, and `src/services/config.service.ts` to confirm exact scripts and webpack asset copying rules for `@electric-sql/pglite`.
- [ ] Confirm Node.js ≥ 20 and target local Docker PG image tag (`pgvector/pgvector:pg17`) for optional Tier 1 setup.

### 10.2 Ready-to-Paste Kickoff Prompt for Epic 1 — Story 1.1 (For Any Coding LLM)

```text
<context>
Repository: vscode-file-exporter (TypeScript strict: true, ES2022, Node16, webpack, ESLint).
Master Plan: _specs/rag-integration/MASTER-PLAN.md (Sections 3, 5, 8, 9 — Epic 1, Story 1.1).

MANDATORY ENTERPRISE ENGINEERING CONSTRAINTS (NON-NEGOTIABLE):
- Separation of Concerns: Dedicated single-responsibility files and classes (max 1 exported class per file).
- Quantitative Budgets:
  * File <= 300 LOC (excluding blanks/comments; target <= 200 LOC)
  * Class <= 220 LOC (max 10 methods)
  * Method/Function <= 45 LOC (target <= 25 LOC)
  * Parameters <= 3 (use typed readonly Request/Options DTOs for >= 3 inputs)
  * Cyclomatic complexity <= 10; Nesting depth <= 3 (use guard clauses/early returns)
- Portability: ZERO `import * as vscode` inside `src/interfaces/rag/**`, `src/services/rag/**`, or `src/mcp/**`.
- Self-Describing Code: Intention-revealing names, boolean prefixes (`is`/`has`/`can`/`should`), `readonly` DTOs, zero `any`, zero magic numbers (centralize in `*.constants.ts`), concise TSDoc on all exported types/classes/methods.
- Security: Zero Neo4j. Remote PostgreSQL connection strings MUST reference VS Code SecretStorage keys, never plaintext `settings.json`.
</context>

<expected>
Implement Epic 1 — Story 1.1 cleanly and completely:
1. Update the repository ESLint config with the scoped Section 3.4 overrides for `src/services/rag/**/*.ts`, `src/mcp/**/*.ts`, and `src/handlers/rag*.ts` (enforcing `max-lines`, `max-lines-per-function`, `max-params`, `complexity`, `max-depth`, `max-classes-per-file`, and `no-restricted-imports` for `vscode` in core layers).
2. Create the dedicated modular interface and error files under `src/interfaces/rag/`:
   - `rag-ontology.interface.ts`
   - `rag-storage.interface.ts`
   - `rag-extractor.interface.ts`
   - `rag-query.interface.ts`
   - `rag-errors.ts` (typed error subclasses: `RagStorageError`, `RagGitWatermarkError`, `RagSecurityViolationError`, `RagEnrichmentError`)
   - `index.ts` (barrel exports)
3. Create `src/services/rag/constants/rag-defaults.constants.ts` containing frozen `as const` default settings, RRF constants, HNSW parameters, and resource guard thresholds.
4. Update `package.json`:
   - Add dependencies `@electric-sql/pglite`, `@electric-sql/pglite-pgvector`, `pg` and devDependency `@types/pg`.
   - Add `contributes.configuration.properties` for `filesExporter.rag.*` (`storageTier`, `pgliteDataDir`, `localPgDataDir`, `host`, `port`, `databaseName`, `username`, `sslMode`, `dockerContainerName`, `dockerImage`, `tenantId`, `ollamaTargetId`, `ollamaModel`, `embeddingModel`, `embeddingDimensions`, `mcpHttpPort`, `mcpAllowWriteTriggers`, `maxCpuLoadRatio`, `minFreeRamMb`, `autoUnloadOllamaOnDrain`). Passwords and connection strings must be stored exclusively via VS Code SecretStorage, never in `settings.json`.
5. Update `src/services/config.service.ts` to expose clean, <= 30 LOC typed getters `getRagStorageConfig()` and `getRagEnrichmentConfig()` resolving `${workspaceFolder}` and `~` via existing path helpers.
6. Verify `npm run compile` and ESLint pass with zero errors and zero warnings.
</expected>

<output>
If any required files (`package.json`, `.eslintrc*` / `eslint.config.*`, `src/services/config.service.ts`) are not yet provided in context, list their exact relative paths first (one per line). Otherwise, return a clean unified git diff patch and a Conventional Commit message (`feat(rag): establish enterprise RAG contracts, defaults, and ESLint SoC gates`).
</output>
