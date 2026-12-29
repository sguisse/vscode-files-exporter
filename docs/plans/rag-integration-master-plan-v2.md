# 🧠 Local-First Evolutive RAG Integration Plan (v2.1) — `vscode-file-exporter`

- **Document ID:** `BMAD-RAG-PG-004`
- **Version:** `v2.1` (Local-First Profile — supersedes `v2.0` Enterprise draft & `BMAD-RAG-PG-002`; retains `BMAD-RAG-PG-003` core remediations)
- **File Path:** `docs/plans/rag-integration-master-plan-v2.md`
- **Date:** 2026-12-29
- **Status:** Local-First Architecture Spine, Hardened Contracts & Executable Roadmap (Decisions Locked — Ready for Epic 0)
- **Database Core:** Local Content-Addressed PostgreSQL Multi-Model (`PGlite` Isolated Child Process; optional local Docker PG 17/18)
- **Compliance Constraints:** Zero Neo4j, Zero CI Dependency, Zero Multi-Tenant/Cloud Overhead, Zero Unconsented Code Execution, Zero Secret Egress, Official MCP SDK v2 (`stdio`)

---

## 📋 0. Executive Summary

This v2.1 local-first master plan defines the streamlined architecture, canonical `PGlite`/PostgreSQL database model, polyglot extraction strategy, local security boundaries, engineering standards, and phased implementation roadmap for integrating an evolutive, Neo4j-free Retrieval-Augmented Generation (RAG) platform directly into `vscode-file-exporter` for **100% local developer usage** (scoped per developer branch with zero CI pipelines, zero managed cloud PostgreSQL, and zero multi-tenant RLS overhead). Retaining every local-critical remediation from `BMAD-RAG-PG-003`, the platform isolates `PGlite` inside a single-writer, OS-locked Index Service child process so the VS Code Extension Host never blocks and concurrent writes can never silently corrupt state. Its content-addressed relational core (`pgvector`, `pg_trgm`, composite repo/snapshot foreign keys, and an $O(V+E)$ state-aware PL/pgSQL frontier BFS blast-radius engine) eliminates branch duplication and rename churn while supporting five-tier polyglot coverage (T0 Inventory → T1 Tree-sitter → optional `redhat.java` LSP / local opt-in T2 SCIP → T3 Framework/Protocol Contracts → T4 local Test Coverage Evidence). All content passes through a length-preserving redaction boundary into a canonical `rag_chunks` store before embedding, summarization, or exposure via an official MCP SDK v2 `stdio` server with prompt-injection quarantine and live staleness envelopes. **Critically, the RAG platform integrates directly into the AI Chat tab:** a bounded **local LLM** (e.g., Ollama / OpenAI-compatible provider) queries the **local RAG MCP server** to autonomously locate, freshness-check, and attach the needed workspace files (with rationale tooltips and pre-flight token budgets) into `AI Chat → References → External Files` before sending the main prompt. Developers manage the system through a machine-scoped VS Code Hybrid Control Plane—featuring safe Database Lifecycle Controls (`Start`/`Restart`/`Stop`/data-location), Diagnostics/Installation Tower, Query Console, Status Bar, a single Lean VSIX sidecar installer, and a zero-coupling `IRagGraphProjectionAdapter` ready for interactive Cytoscape.js Graph RAG visualization.

---

## 🎯 1. BMAD Synthesis: Audit Remediation & 10 Beyond-Sonnet Innovations

### 1.1 Empirical Blockers & Repository Realities Remediated from `BMAD-RAG-PG-003`

| Audit ID | Root Defect Verified in Audit | Architectural Remediation Enforced in v2 |
| :--- | :--- | :--- |
| **B1 & B4** | Unidirectional blast radius missed cross-service impact (`PRODUCES_EVENT`, `EXPOSES`); `UNION ALL` CTE exploded exponentially (4.8 s at depth 5). | `rag_edge_kinds` declares per-edge propagation (`to_source`, `to_target`, `both`) + new `EXPOSES` edge + **PL/pgSQL $O(V+E)$ Frontier BFS (`rag_bfs_blast_radius`)** with transition guard & hard caps. |
| **B2 & B3** | `PGlite` does not lock `PGDATA` (silent write loss across processes) and WASM queries block the Node event loop (freezing VS Code). | **Dedicated Single-Writer Index Service Child Process** with exclusive OS file lock + stale-PID recovery + authenticated local IPC socket. Zero SQL on Extension Host thread. |
| **B5** | Java/C++ method overloads collided on `qualified_name` unique key. | **Dual-Anchor Identity**: `(file_version_id, entity_type, container, name, start_line, arity)` + disambiguated `symbol_key` + `rag_symbol_aliases`. |
| **B6 & M8** | Repo `.rag/arch-rules.yaml` raw `sql_check` enabled SQL injection; workspace settings could redirect DB host. | **Zero executable content from repo**: declarative YAML DSL compiled to parameterized queries under a read-only DB role + `statement_timeout`; all DB settings strictly **machine-scoped** (`ConfigurationTarget.Global`). |
| **B7 & B8** | Snippets read verbatim disk files and external indexers bypassed redaction; no content store existed. | Canonical **`rag_chunks`** table storing redacted text; all snippets, embeddings, logs, and LLM prompts read exclusively from `rag_chunks`; external analyzers run on redacted/filtered shadow copies. |
| **M1–M7** | Global rule PK, unscoped cross-repo edges, mixed-model HNSW indexes, branch duplication, watermark collisions, missing `repo_id` on MCP tools. | Composite `(tenant_id, repo_id, ...)` PKs/FKs across local repos (`tenant_id = 'local'`, RLS omitted in local single-user profile); per-model partial HNSW indexes; content-addressed branch snapshots + dirty overlays; explicit `repo_id` + `snapshot_id` on every MCP tool. |
| **Repo Reality** | Flat `eslint.config.mjs` (no `.eslintrc.json`), no `npm run lint` / `*.spec.ts` runner, `.vscodeignore` excludes `node_modules`, 27 MB PGlite vs. 6.4 MB VSIX, `OllamaProvider.disconnect()` evicts all models, `engines.vscode ^1.80.0` too old for Node 20+. | Epic 0 configures flat `eslint.config.mjs` + `npm run lint` + Node/Vitest TS test runner, raises `engines.vscode` to `^1.151.0` (verified local: Volta 2.0.2, Node v24.18.0, NPM 11.16.0, Maven 3.10.3, Java 23.0.1), adopts a **single Lean VSIX sidecar**, and adds model-scoped Ollama unload. |

### 1.2 Ten Systems-Level Innovations Beyond `BMAD-RAG-PG-003`

1. **$O(V+E)$ State-Aware PL/pgSQL Frontier BFS (`rag_bfs_blast_radius`):** Fixes the subtle re-expansion flaw in recursive `UNION (node_id, depth)`, enforces the `IMPLEMENTS(up) → IMPLEMENTS(down)` sibling-bounce guard in real executable SQL, enforces `p_max_nodes` + `p_max_depth`, and returns exact causal parent edges.
2. **Dual-Anchor Symbol Reconciliation (`Span Anchor` + `rag_symbol_aliases`):** Prevents T1 Tree-sitter vs. T2 SCIP split-brain duplication when raw syntactic types upgrade to compiler-resolved FQNs—requiring zero re-embedding when T2 completes.
3. **Concrete Content-Addressed PostgreSQL DDL with Snapshot GC & HNSW Compaction:** Deduplicates files, symbols, redacted chunks, summaries, and vectors across all branches and renames, while actively preventing PGlite WASM bloat via snapshot retention policies and HNSW dead-tuple compaction thresholds.
4. **Length-Preserving Byte-Offset Redaction & Shared Cross-Language Spec:** Preserves exact byte offsets and `\n` counts (`REDACTED_0001____`) so AST/SCIP `line:col` spans never drift, backed by one `rag-redaction-rules.json` contract shared between Python (`files-exporter.py`) and TypeScript (`RagRedactionService`) plus Shannon entropy secret detectors.
5. **Zero-Trust Freshness Envelope & Sub-200ms Single-File Micro-Sync:** Every MCP response checks live workspace `(mtime, size)` fingerprints against the queried snapshot, injecting `stale_files` warnings—or running a sub-200ms T1 micro-sync in `strict` mode—so agents never patch stale lines.
6. **Single Local Lean VSIX (Lazy Verified Runtime Sidecar):** Keeps the VSIX under 8 MB by downloading SHA-256 verified `PGlite` + `web-tree-sitter` grammar packs into `globalStorageUri/rag-runtime/<version>/` on first activation (no air-gapped CI bundle required).
7. **Deterministic Graph Community Detection (`rag_communities`) & Snapshot Diffing:** Runs pure-TS Leiden/Louvain clustering (< 100 ms, 0 LLM tokens) to compute bounded contexts, god-nodes, bridge chokepoints, and architectural drift (`rag_compare_snapshots`).
8. **Model-Scoped Ollama Lease, Cross-Platform Resource Governor & Zero-Ollama ONNX Mode:** Unloads only RAG-owned Ollama models (`keep_alive: 0`), replaces broken Windows `os.loadavg()` with cross-platform `os.cpus()` tick-delta sampling, and supports bundled ONNX int8 embeddings for 8 GB laptops without Ollama.
9. **Structural Prompt-Injection Quarantine & Local Eval Benchmark:** Strips Unicode smuggling characters, wraps MCP code/doc outputs in randomized per-response boundary nonces (`<rag_untrusted_source nonce="...">`), pairs a local Extractor Precision/Recall corpus with a local Retrieval/Token-Savings benchmark (`npm run rag:eval` — MRR@5, nDCG@10), and logs non-content metrics locally.
10. **AI Chat Local-LLM ↔ Local MCP Auto-Context Retriever + Cytoscape.js Projection Contract:** Connects the AI Chat tab to a configured **local LLM** (Ollama / OpenAI-compatible API) that invokes local RAG MCP tools to discover, verify, and attach needed workspace files directly into `AI Chat → References → External Files`, paired with safe local DB lifecycle controls (`Start`/`Restart`/`Stop`/data-location) and `IRagGraphProjectionAdapter` for Epic 8 Cytoscape.js Graph RAG.

---

## 🏗️ 2. Revised Enterprise Architecture (Single-Writer Isolated Service)

### 2.1 Process Isolation & Ports-and-Adapters Topology

```mermaid
flowchart TB
    subgraph Presentation["Layer 1: Presentation (VS Code Webview — Zero Node/SQL)"]
        UI["RAG Main Tab<br/>(Dashboard & DB Controls | Tower/Diagnostics | Query Console)"]
        AIChat["AI Chat Tab<br/>(Auto-Retrieve Needed Files via Local LLM + MCP)"]
        ExportBridge["Export Tab<br/>(Shared Filters & Redaction Rules)"]
        CytoscapeUI["[Future Epic 8] Cytoscape.js Graph RAG Canvas<br/>(Interactive Blast Radius & Community Explorer)"]
    end

    subgraph Adapters["Layer 2: Thin Process-Boundary Adapters"]
        HostAdapter["VS Code Extension Host Adapter<br/>(RagHandler, StatusBar, SecretStorage — Zero SQL)"]
        McpAdapter["Official MCP SDK v2 Adapter<br/>(Local stdio + Nonce Quarantine)"]
        CliAdapter["AI Chat Local-LLM Retriever<br/>(Ollama / Local API <-> Local MCP Tool Loop)"]
    end

    subgraph IndexProcess["Layer 3: Isolated Single-Writer Index Service Child Process (OS-Locked)"]
        IpcServer["Authenticated Local Socket / Loopback IPC<br/>(OS Exclusive Lock + Stale-PID Recovery)"]
        SyncOrch["RagSyncOrchestratorService<br/>(Git Watermark + Merkle Fallback + Micro-Sync)"]
        QueryFacade["RagQueryFacadeService<br/>(Freshness Envelope + Hybrid RRF + Communities)"]
        DbLifecycle["RagDatabaseLifecycleService<br/>(Machine-Scoped Start/Restart/Stop/Config)"]
        RulesEngine["RagDeclarativeArchRulesService<br/>(No Raw Repo SQL — Parameterized Read-Only)"]
    end

    subgraph Domain["Layer 4: Pluggable Analyzers, Redaction & Enrichment (Zero vscode)"]
        Redaction["RagRedactionGateService<br/>(Length-Preserving + Shared Rules + Entropy)"]
        TierAnalyzers["T0 Inventory | T1 Tree-sitter | redhat.java LSP (Opt-in)<br/>T2 SCIP (Local Opt-in) | T3 Protocol | T4 Local Coverage"]
        Community["Pure-TS Leiden Community & Drift Engine"]
        EnrichWorker["Deferred Semantic Worker (Epic 6)<br/>(Model-Scoped Ollama Lease / ONNX Embeddings)"]
    end

    subgraph Persistence["Layer 5: Content-Addressed Repositories & Pure Utils"]
        Repos["SnapshotRepo | SymbolRepo | ChunkRepo | SearchRepo | BlastRadiusRepo"]
        Utils["Pure Utils: DualAnchorId | FrontierBfs | TokenBudget | Mermaid | CytoscapeBuilder"]
    end

    subgraph Storage["Layer 6: Portable PostgreSQL Drivers (IRagStorageDriver)"]
        PGlite["Tier 0: Embedded PGlite (PG 19 WASM)<br/>(globalStorageUri — Single Process Owner)"]
        DockerPG["Tier 1: Opt-In Local Docker PG 17/18<br/>(Compose in globalStorageUri — Never in Repo)"]
    end

    subgraph Legend["🎨 Legend — Color by Architectural Concern"]
        direction LR
        L1["Presentation / Webview UI"]
        L2["Host, MCP & CLI Adapters"]
        L3["Isolated Index Service Process"]
        L4["Analyzers, Redaction & Enrichment"]
        L5["Repositories & Pure Utils"]
        L6["PostgreSQL Storage Drivers"]
        L7["Future Graph RAG (Cytoscape.js)"]
    end

    Presentation <--> HostAdapter
    CytoscapeUI -.->|"Cytoscape JSON { nodes, edges }"| HostAdapter
    HostAdapter <-->|"Auth IPC"| IpcServer
    McpAdapter <-->|"Auth IPC"| IpcServer
    CliAdapter <-->|"Auth IPC / Direct PG"| IpcServer
    IpcServer --> SyncOrch & QueryFacade & DbLifecycle & RulesEngine
    SyncOrch --> Redaction --> TierAnalyzers --> Repos
    SyncOrch --> Community --> Repos
    SyncOrch -.-> EnrichWorker
    QueryFacade --> Repos & Utils
    RulesEngine --> Repos
    Repos --> Storage
    DbLifecycle --> Storage

    classDef presentation fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A
    classDef adapters fill:#F3E8FF,stroke:#7E22CE,stroke-width:2px,color:#3B0764
    classDef indexProc fill:#CCFBF1,stroke:#0F766E,stroke-width:2px,color:#134E4A
    classDef domain fill:#FEF3C7,stroke:#B45309,stroke-width:2px,color:#78350F
    classDef persistence fill:#E0E7FF,stroke:#4338CA,stroke-width:2px,color:#312E81
    classDef storage fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef futureGraph fill:#FCE7F3,stroke:#BE185D,stroke-width:2px,stroke-dasharray:5 5,color:#831843

    class UI,AIChat,ExportBridge,L1 presentation
    class HostAdapter,McpAdapter,CliAdapter,L2 adapters
    class IpcServer,SyncOrch,QueryFacade,DbLifecycle,RulesEngine,L3 indexProc
    class Redaction,TierAnalyzers,Community,EnrichWorker,L4 domain
    class Repos,Utils,L5 persistence
    class PGlite,DockerPG,L6 storage
    class CytoscapeUI,L7 futureGraph

    style Presentation fill:#EFF6FF,stroke:#3B82F6,stroke-width:1.5px
    style Adapters fill:#FAF5FF,stroke:#9333EA,stroke-width:1.5px
    style IndexProcess fill:#F0FDFA,stroke:#14B8A6,stroke-width:1.5px
    style Domain fill:#FFFBEB,stroke:#D97706,stroke-width:1.5px
    style Persistence fill:#EEF2FF,stroke:#6366F1,stroke-width:1.5px
    style Storage fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style Legend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

#### 🎨 Diagram Color Legend (By Concern)

| Color Swatch | Architectural Concern | Non-Negotiable Boundary |
| :--- | :--- | :--- |
| 🟦 `#DBEAFE` / `#1D4ED8` | **Presentation (Webview UI)** | Zero Node.js APIs, zero SQL, zero plaintext secrets. |
| 🟪 `#F3E8FF` / `#7E22CE` | **Host, MCP & Local Retriever Adapters** | Thin protocol translation + bounded local-LLM MCP tool loop; Extension Host never executes SQL or WASM. |
| 🟩 `#CCFBF1` / `#0F766E` | **Isolated Index Service Process** | Single writer holding exclusive OS lock on PGlite; serves IPC clients over local socket/loopback. |
| 🟨 `#FEF3C7` / `#B45309` | **Analyzers, Redaction & Enrichment** | Mandatory redaction gate, tiered analyzers (T0–T4), Leiden clustering, deferred Ollama worker. |
| 🟦 `#E0E7FF` / `#4338CA` | **Repositories & Pure Utils** | Single-aggregate parameterized SQL + stateless pure functions (`DualAnchorId`, `CytoscapeBuilder`). |
| 🟢 `#DCFCE7` / `#15803D` | **PostgreSQL Storage Drivers** | Local-first PG contract (`PGlite` PG 19 primary; optional local Docker PG 17/18). |
| 🩷 `#FCE7F3` / `#BE185D` *(dashed)* | **Future Graph RAG (Cytoscape.js)** | Zero-coupling visualization projection activated in Epic 8 upon user demand. |

### 2.2 Future Evolution: Interactive Graph RAG with Cytoscape.js (Epic 8)

Graph visualization stays strictly decoupled behind `IRagGraphProjectionAdapter`. Any blast radius, community map, or architectural violation query projects directly from canonical PostgreSQL tables (`rag_snapshot_nodes`, `rag_snapshot_edges`, `rag_communities`) into Cytoscape.js without adding a second graph database.

```mermaid
flowchart LR
    subgraph PGCore["Canonical PostgreSQL Graph (Zero Neo4j)"]
        SnapView["rag_snapshot_nodes + rag_snapshot_edges"]
        CommTbl["rag_communities (Leiden Clusters)"]
        BfsFn["rag_bfs_blast_radius() O(V+E) PL/pgSQL"]
    end

    subgraph Projection["Pure Projection Layer (IRagGraphProjectionAdapter)"]
        Facade["RagQueryFacadeService"]
        CytoBuilder["rag-cytoscape-builder.util.ts"]
        CapFilter["Progressive Cap (<= 250 nodes) + Layout Hint"]
    end

    subgraph CytoscapeCanvas["Interactive Cytoscape.js Canvas (Future Epic 8)"]
        Canvas["Bundled Cytoscape.js (Zero CDN / CSP Nonce)<br/>dagre | fcose | concentric + Concern Legend"]
        Inspector["Node Inspector (Redacted Chunk + Semantic Card + file:line)"]
        BridgeAI["+ Attach Selected Subgraph to AI Chat"]
    end

    subgraph GraphLegend["🎨 Legend — Graph RAG Flow Concerns"]
        direction LR
        GL1["PostgreSQL Canonical Graph"]
        GL2["Pure Projection & Capping"]
        GL3["Cytoscape.js Interactive UI"]
        GL4["Editor & AI Chat Bridge"]
    end

    SnapView & CommTbl --> BfsFn --> Facade
    Facade --> CytoBuilder --> CapFilter
    CapFilter -.->|"RagCytoscapeGraphPayload"| Canvas
    Canvas --> Inspector
    Canvas --> BridgeAI

    classDef pgSource fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef projection fill:#E0E7FF,stroke:#4338CA,stroke-width:2px,color:#312E81
    classDef cytoFuture fill:#FCE7F3,stroke:#BE185D,stroke-width:2px,stroke-dasharray:5 5,color:#831843
    classDef uiBridge fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A

    class SnapView,CommTbl,BfsFn,GL1 pgSource
    class Facade,CytoBuilder,CapFilter,GL2 projection
    class Canvas,Inspector,GL3 cytoFuture
    class BridgeAI,GL4 uiBridge

    style PGCore fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style Projection fill:#EEF2FF,stroke:#6366F1,stroke-width:1.5px
    style CytoscapeCanvas fill:#FDF2F8,stroke:#EC4899,stroke-width:1.5px,stroke-dasharray:5 5
    style GraphLegend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

---

## 🔍 3. Five-Tier Polyglot Coverage Strategy & Dual-Anchor Identity

No single parser solves Java, TypeScript, TSX, JavaScript, Python, configs, IaC, and docs. Every analyzer declares its tier, capabilities, execution safety, and produces explicit **coverage gaps**—never synthetic fallback data.

| Tier | Role | Java | TS / TSX | JavaScript | Python | Config / IaC / Docs | Execution Cadence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T0 Inventory** | File tree, language, SHA-256, category | All | All | All | All | JSON, YAML, XML, TOML, SQL, MD, `.mmd`, K8s, TF | Every sync (ms) |
| **T1 Syntax** *(mandatory)* | Definitions, scopes, imports, call sites, spans | `web-tree-sitter` + official `tree-sitter-java` | + `tree-sitter-typescript` (`.ts`, `.tsx`) | + `tree-sitter-javascript` | + `tree-sitter-python` | Structured parsers + Mermaid/MD AST | Per changed file (incremental) |
| **T2 Resolved** *(local opt-in)* | Exact overloads, interface dispatch, FQNs | `scip-java` *(manual command behind Workspace Trust + consent modal, avoid `clean` by default)* + optional `redhat.java` LSP adapter *(caveat: JDK 23.0.1 is non-LTS; `scip-java` targets 3 recent LTS releases — prefer LSP or LTS JDK if compiler API fails)* | `scip-typescript` *(runs on staging copy)* | `scip-typescript` | `scip-python` *(paired with T1 scopes)* | Schema validators (OpenAPI/AsyncAPI/Proto) | Whole project on manual demand (local background); stale badge shown until refreshed |
| **T3 Protocol & Framework** | Cross-language & cross-service edges | Spring (`@GetMapping`, `@KafkaListener`, `KafkaTemplate`, `@Value`, `@FeignClient`, JPA) | JSX, hooks, `fetch`/`axios`, Express, Nest, Next routes | `require`, `module.exports`, Express | FastAPI, Flask, Django, Celery, Kafka, SQLAlchemy | OpenAPI ↔ Client, Kafka Topic ↔ Producer/Consumer, Config Key ↔ Env/Value, SQL ↔ ORM | Per file + snapshot batch linker |
| **T4 Test Evidence** | Actual runtime test-to-code coverage | JaCoCo XML (per-test contexts when available) | LCOV | LCOV | `coverage.py` JSON | Local test report artifacts | Imported from local test runs when files exist on disk |

### 3.1 Dual-Anchor Symbol Reconciliation & Merge Precedence
1. **Structural Span Anchor (T1 & T2 invariant):** `span_anchor = sha256(file_version_id || ':' || entity_type || ':' || container_name || ':' || name || ':' || start_line || ':' || arity)`. Because T1 and T2 inspect the exact same length-preserved file version, both produce the identical `span_anchor`.
2. **Semantic `symbol_key` + Alias Table:** T1 emits a syntactic `symbol_key` (including parameter arity/raw types); when T2 SCIP resolves full types (e.g., `java.util.List<com.acme.Order>`), it updates the canonical `symbol_key` and records the T1 syntactic key in `rag_symbol_aliases`. **Result:** Zero duplicate nodes, overload safety (B5), and zero embedding/summary invalidation when T2 finishes.
3. **Deterministic Merge Precedence:** `CONTRACT_SCHEMA` > `SCIP_RESOLVED` > `LSP_RESOLVED` > `SYNTAX_UNIQUE` > `EXTERNAL_TOOL_INFERRED` > `LLM_INFERRED`. Every assertion is retained in `rag_evidence` with provenance. Unresolved calls are explicitly recorded as unresolved—never guessed.
4. **Degraded-Mode Visibility:** `rag_check_freshness` always reports the highest tier achieved per language, T2 staleness state, unresolved call ratio, and parse errors.

---

## 📐 4. Enterprise Coding Standards, Separation of Concerns & Quality Gates

All code in `vscode-file-exporter` complies with strict unidirectional layering and automated enforcement aligned with the repository's **flat `eslint.config.mjs`** (not legacy `.eslintrc.json`).

### 4.1 Quantitative Code Budgets (Ratchet-Enforced)

| Dimension | Soft Target | Enforcement Level | Rule |
| :--- | :---: | :---: | :--- |
| **Core Layer Isolation (`no-restricted-imports: vscode`)** | 0 imports | **ERROR (Hard Block)** | Zero `vscode` imports in `src/interfaces/rag/**`, `src/services/rag/**`, `src/mcp/**`, `src/rag-service/**`. |
| **Cyclomatic Complexity (`complexity`)** | ≤ 7 | **ERROR at > 10** | Decompose with strategy maps, polymorphism, and guard clauses. |
| **Block Nesting Depth (`max-depth`)** | ≤ 2 | **ERROR at > 3** | Mandatory early returns. |
| **Parameters per Function (`max-params`)** | ≤ 2 | **ERROR at > 3** | Use a single `readonly *Request` / `*Options` DTO for ≥ 3 inputs. |
| **Public Classes per File (`max-classes-per-file`)** | 1 | **ERROR at > 1** | One cohesive exported class per file. |
| **Type Safety (`no-explicit-any`, `no-floating-promises`)** | 0 violations | **ERROR (Hard Block)** | Explicit return types and `readonly` DTOs everywhere. |
| **LOC per File / Class / Method** | ≤ 200 / 150 / 25 | **WARN at 300 / 220 / 45 (CI Ratchet)** | Warn + CI baseline ratchet prevents arbitrary artificial fragmentation while blocking god-classes. |

### 4.2 Flat ESLint Configuration Snippet (`eslint.config.mjs`)

```javascript
// Append to repository flat config array in eslint.config.mjs (Story 0.3)
export const ragEnterpriseRules = [
  {
    files: ['src/interfaces/rag/**/*.ts', 'src/services/rag/**/*.ts', 'src/mcp/**/*.ts', 'src/rag-service/**/*.ts'],
    rules: {
      'complexity': ['error', 10],
      'max-depth': ['error', 3],
      'max-params': ['error', 3],
      'max-classes-per-file': ['error', 1],
      'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['warn', { max: 45, skipBlankLines: true, skipComments: true }],
      '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
      '@typescript-eslint/explicit-member-accessibility': ['error', { accessibility: 'explicit' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      'no-restricted-imports': ['error', {
        paths: [{
          name: 'vscode',
          message: 'Core RAG, Storage, Index Service, and MCP layers must remain VS Code-agnostic.'
        }]
      }]
    }
  },
  {
    files: ['src/handlers/rag*.ts', 'src/views/rag-*.ts'],
    rules: {
      'complexity': ['error', 10],
      'max-params': ['error', 3],
      'max-lines-per-function': ['warn', { max: 35, skipBlankLines: true, skipComments: true }]
    }
  }
];
```

### 4.3 Self-Describing Naming & File Taxonomy
- **Strict File Suffixes:** `*.interface.ts`, `*.constants.ts`, `*.util.ts` (pure, zero I/O), `*.mapper.ts`, `*.driver.ts`, `*.repository.ts` (single-aggregate SQL only), `*.analyzer.ts` (pluggable T0–T4 adapters), `*.service.ts`, `*.controller.ts`, `*.transport.ts`, `*.handler.ts`, `*.component.js`, `*.spec.ts`.
- **Self-Describing Identifiers:** `<verb><DomainNoun>` methods, boolean prefixes (`is`/`has`/`can`/`should`/`allow`), zero cryptic abbreviations (`mgr`, `svc`, `cfg`, `tmp`, `val`), typed domain errors (`RagStorageError`, `RagLockError`, `RagRedactionError`, `RagSecurityError`, `RagAnalyzerError`), concise TSDoc contracts documenting invariants and failure modes.

---

## 🗄️ 5. Hardened PostgreSQL Canonical Schema v2 (Content-Addressed, Zero-Duplication, Real RLS)

File: `src/services/rag/storage/migrations/001_init_canonical_rag_v2.sql`

```sql
-- ============================================================================
-- Local-First Evolutive RAG v2.1 — Content-Addressed Canonical PostgreSQL DDL
-- Primary target: Embedded PGlite (PG 19 WASM); optional local Docker PG 17/18.
-- Required Extensions: pgvector, pg_trgm (zero Neo4j, zero Apache AGE)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ----------------------------------------------------------------------------
-- 0. Data-Driven Vocabulary Registries (AD-5: No CHECK migrations per framework)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_entity_kinds (
    entity_type        TEXT PRIMARY KEY,              -- e.g. 'method', 'class', 'spring.bean', 'api.endpoint'
    concern_group      TEXT NOT NULL CHECK (concern_group IN (
                           'code', 'config', 'doc', 'diagram', 'protocol', 'test', 'container'
                       )),
    description        TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS rag_edge_kinds (
    edge_type          TEXT PRIMARY KEY,
    propagation_dir    TEXT NOT NULL CHECK (propagation_dir IN ('to_source', 'to_target', 'both', 'none')),
    is_interface_up    BOOLEAN NOT NULL DEFAULT FALSE, -- TRUE for IMPLEMENTS / OVERRIDES (sibling-bounce guard)
    is_cross_boundary  BOOLEAN NOT NULL DEFAULT FALSE,
    description        TEXT NOT NULL DEFAULT ''
);

-- Seed core canonical entity and edge vocabularies idempotently
INSERT INTO rag_entity_kinds (entity_type, concern_group, description) VALUES
    ('repository',   'container', 'Git repository root'),
    ('package',      'container', 'Package, namespace, or workspace module'),
    ('file',         'container', 'Source, config, or doc file'),
    ('class',        'code',      'Class, struct, record, or enum'),
    ('interface',    'code',      'Interface, trait, or protocol'),
    ('method',       'code',      'Class method or constructor'),
    ('function',     'code',      'Top-level or nested function'),
    ('field',        'code',      'Class field or module constant'),
    ('config_key',   'config',    'Flattened configuration key or env variable'),
    ('iac_resource', 'config',    'Terraform, Kubernetes, Helm, or Dockerfile resource'),
    ('doc_section',  'doc',       'Markdown/AsciiDoc heading section or ADR'),
    ('diagram_node', 'diagram',   'Mermaid or C4 diagram node'),
    ('api_endpoint', 'protocol',  'HTTP/REST/gRPC/GraphQL endpoint contract'),
    ('event_topic',  'protocol',  'Kafka/RabbitMQ/PubSub topic or queue'),
    ('db_table',     'protocol',  'SQL database table or view'),
    ('test_case',    'test',      'Unit, integration, or E2E test symbol')
ON CONFLICT (entity_type) DO NOTHING;

INSERT INTO rag_edge_kinds (edge_type, propagation_dir, is_interface_up, is_cross_boundary, description) VALUES
    ('CONTAINS',       'none',      FALSE, FALSE, 'Structural containment'),
    ('IMPORTS',        'to_source', FALSE, FALSE, 'Importer affected when imported module changes'),
    ('CALLS',          'to_source', FALSE, FALSE, 'Caller affected when callee changes'),
    ('CALLS_REMOTE',   'to_source', FALSE, TRUE,  'Remote client affected when endpoint contract changes'),
    ('EXPOSES',        'to_target', FALSE, TRUE,  'Endpoint contract affected when server handler changes'),
    ('INHERITS',       'to_source', FALSE, FALSE, 'Subclass affected when base class changes'),
    ('IMPLEMENTS',     'both',      TRUE,  FALSE, 'Bidirectional with sibling-bounce guard'),
    ('USES_TYPE',      'to_source', FALSE, FALSE, 'Consumer affected when type changes'),
    ('READS_CONFIG',   'to_source', FALSE, TRUE,  'Code symbol affected when config key changes'),
    ('CONFIGURES',     'to_target', FALSE, TRUE,  'Target resource affected when config changes'),
    ('DEPLOYS',        'to_target', FALSE, TRUE,  'Service affected when IaC deployment changes'),
    ('PRODUCES_EVENT', 'to_target', FALSE, TRUE,  'Event topic affected when producer payload changes'),
    ('CONSUMES_EVENT', 'to_source', FALSE, TRUE,  'Consumer affected when event topic payload changes'),
    ('WRITES_TABLE',   'to_target', FALSE, TRUE,  'Table affected when writer schema/behavior changes'),
    ('READS_TABLE',    'to_source', FALSE, TRUE,  'Reader affected when table schema/behavior changes'),
    ('DOCUMENTS',      'to_source', FALSE, FALSE, 'Doc/diagram drifts when documented symbol changes'),
    ('TESTS',          'to_source', FALSE, FALSE, 'Test case affected when tested symbol changes')
ON CONFLICT (edge_type) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Repositories (Multi-Tenant Root Scope — AD-12)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_repositories (
    tenant_id          TEXT NOT NULL DEFAULT 'local',
    repo_id            TEXT NOT NULL,
    name               TEXT NOT NULL,
    normalized_remote  TEXT,
    default_branch     TEXT NOT NULL DEFAULT 'main',
    metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id)
);

-- ----------------------------------------------------------------------------
-- 2. Content-Addressed Redacted Chunks Store (B7, B8, AD-3, AD-9)
--    Single source of truth for snippets, embeddings, and LLM summaries.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_chunks (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    chunk_sha          TEXT NOT NULL,                 -- sha256(redacted_content)
    redacted_content   TEXT NOT NULL,                 -- length-preserved redacted text ONLY
    byte_length        INT  NOT NULL,
    line_count         INT  NOT NULL,
    redaction_count    INT  NOT NULL DEFAULT 0,
    redaction_version  TEXT NOT NULL DEFAULT '1.0.0',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, chunk_sha),
    FOREIGN KEY (tenant_id, repo_id) REFERENCES rag_repositories(tenant_id, repo_id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- 3. Content-Addressed File Versions (Shared Across All Branches & Renames)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_file_versions (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    file_version_id    TEXT NOT NULL,                 -- sha256(content_sha:extractor_id:extractor_version)
    content_sha        TEXT NOT NULL,
    language           TEXT NOT NULL,
    file_category      TEXT NOT NULL,
    extractor_id       TEXT NOT NULL,
    extractor_version  TEXT NOT NULL,
    tier_reached       SMALLINT NOT NULL DEFAULT 1,   -- 0=inventory, 1=syntax, 2=resolved
    parse_status       TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok', 'partial', 'skipped', 'error')),
    parse_error        TEXT,
    file_chunk_sha     TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, file_version_id),
    FOREIGN KEY (tenant_id, repo_id) REFERENCES rag_repositories(tenant_id, repo_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, file_chunk_sha)
        REFERENCES rag_chunks(tenant_id, repo_id, chunk_sha) ON DELETE SET NULL
);

-- ----------------------------------------------------------------------------
-- 4. Content-Addressed File Symbols (Dual-Anchor Identity — B5, AD-4)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_file_symbols (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    symbol_id          TEXT NOT NULL,                 -- sha256(file_version_id:span_anchor)
    file_version_id    TEXT NOT NULL,
    span_anchor        TEXT NOT NULL,                 -- deterministic T1/T2 bridge anchor
    symbol_key         TEXT NOT NULL,                 -- lang:module:container:name(param_sig)
    entity_type        TEXT NOT NULL REFERENCES rag_entity_kinds(entity_type),
    name               TEXT NOT NULL,
    qualified_name     TEXT NOT NULL,
    signature          TEXT,
    visibility         TEXT,
    start_line         INT  NOT NULL DEFAULT 1,
    end_line           INT  NOT NULL DEFAULT 1,
    ast_body_hash      TEXT,
    chunk_sha          TEXT,                          -- FK to redacted symbol snippet in rag_chunks
    confidence         TEXT NOT NULL DEFAULT 'EXTRACTED',
    metrics            JSONB NOT NULL DEFAULT '{}'::jsonb,
    attributes         JSONB NOT NULL DEFAULT '{}'::jsonb,
    search_tokens      TEXT NOT NULL DEFAULT '',
    search_tsv         TSVECTOR GENERATED ALWAYS AS (
                           setweight(to_tsvector('simple', coalesce(name, '')), 'A') ||
                           setweight(to_tsvector('simple', coalesce(qualified_name, '')), 'B') ||
                           setweight(to_tsvector('english', coalesce(search_tokens, '')), 'C')
                       ) STORED,
    PRIMARY KEY (tenant_id, repo_id, symbol_id),
    UNIQUE (tenant_id, repo_id, file_version_id, span_anchor),
    FOREIGN KEY (tenant_id, repo_id, file_version_id)
        REFERENCES rag_file_versions(tenant_id, repo_id, file_version_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, chunk_sha)
        REFERENCES rag_chunks(tenant_id, repo_id, chunk_sha) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_rag_sym_file_ver ON rag_file_symbols (tenant_id, repo_id, file_version_id);
CREATE INDEX IF NOT EXISTS idx_rag_sym_key      ON rag_file_symbols (tenant_id, repo_id, symbol_key);
CREATE INDEX IF NOT EXISTS idx_rag_sym_tsv      ON rag_file_symbols USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_rag_sym_qname    ON rag_file_symbols USING GIN (qualified_name gin_trgm_ops);

-- ----------------------------------------------------------------------------
-- 5. Snapshots & Personal Overlays (AD-3, M4, M6: Zero Multi-Dev Overwrites)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_snapshots (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,                 -- sha256(branch:commit_sha:owner_id:is_dirty)
    branch_name        TEXT NOT NULL,
    commit_sha         TEXT NOT NULL,
    owner_id           TEXT NOT NULL DEFAULT 'local', -- local developer branch/dirty-overlay scope
    is_dirty_overlay   BOOLEAN NOT NULL DEFAULT FALSE,
    is_pinned          BOOLEAN NOT NULL DEFAULT FALSE,
    parent_snapshot_id TEXT,
    sync_mode          TEXT NOT NULL CHECK (sync_mode IN ('full', 'git_diff', 'merkle_fallback', 'micro_sync')),
    coverage_summary   JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, snapshot_id),
    FOREIGN KEY (tenant_id, repo_id) REFERENCES rag_repositories(tenant_id, repo_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rag_snap_lookup
    ON rag_snapshots (tenant_id, repo_id, branch_name, owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rag_snapshot_files (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,
    rel_path           TEXT NOT NULL,
    file_version_id    TEXT NOT NULL,
    PRIMARY KEY (tenant_id, repo_id, snapshot_id, rel_path),
    FOREIGN KEY (tenant_id, repo_id, snapshot_id)
        REFERENCES rag_snapshots(tenant_id, repo_id, snapshot_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, file_version_id)
        REFERENCES rag_file_versions(tenant_id, repo_id, file_version_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_rag_snap_files_ver
    ON rag_snapshot_files (tenant_id, repo_id, file_version_id);

-- Symbol aliases map T1 syntactic keys & SCIP IDs onto canonical snapshot symbols
CREATE TABLE IF NOT EXISTS rag_symbol_aliases (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,
    alias_key          TEXT NOT NULL,
    canonical_symbol_id TEXT NOT NULL,
    PRIMARY KEY (tenant_id, repo_id, snapshot_id, alias_key),
    FOREIGN KEY (tenant_id, repo_id, snapshot_id)
        REFERENCES rag_snapshots(tenant_id, repo_id, snapshot_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, canonical_symbol_id)
        REFERENCES rag_file_symbols(tenant_id, repo_id, symbol_id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- 6. Snapshot-Scoped Directed Edges & Evidence (M2: Composite FKs Prevent Leaks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_snapshot_edges (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,
    edge_id            TEXT NOT NULL,
    source_symbol_id   TEXT NOT NULL,
    target_symbol_id   TEXT NOT NULL,
    edge_type          TEXT NOT NULL REFERENCES rag_edge_kinds(edge_type),
    extractor_id       TEXT NOT NULL,
    confidence         TEXT NOT NULL DEFAULT 'EXTRACTED',
    weight             REAL NOT NULL DEFAULT 1.0,
    evidence           JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (tenant_id, repo_id, snapshot_id, edge_id),
    FOREIGN KEY (tenant_id, repo_id, snapshot_id)
        REFERENCES rag_snapshots(tenant_id, repo_id, snapshot_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, source_symbol_id)
        REFERENCES rag_file_symbols(tenant_id, repo_id, symbol_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, target_symbol_id)
        REFERENCES rag_file_symbols(tenant_id, repo_id, symbol_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rag_edges_src ON rag_snapshot_edges (tenant_id, repo_id, snapshot_id, source_symbol_id, edge_type);
CREATE INDEX IF NOT EXISTS idx_rag_edges_dst ON rag_snapshot_edges (tenant_id, repo_id, snapshot_id, target_symbol_id, edge_type);

-- Deterministic Leiden/Louvain Communities per Snapshot (0 LLM tokens)
CREATE TABLE IF NOT EXISTS rag_communities (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,
    community_id       INT  NOT NULL,
    label              TEXT NOT NULL,
    member_count       INT  NOT NULL DEFAULT 0,
    hub_symbol_ids     TEXT[] NOT NULL DEFAULT '{}',
    metrics            JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (tenant_id, repo_id, snapshot_id, community_id),
    FOREIGN KEY (tenant_id, repo_id, snapshot_id)
        REFERENCES rag_snapshots(tenant_id, repo_id, snapshot_id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- 7. Content-Addressed Semantics & Per-Model Embeddings (AD-3, AD-8, M3, M4)
--    Keyed by chunk_sha: branch switches and renames trigger ZERO LLM/vector churn.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_semantic_contexts (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    chunk_sha          TEXT NOT NULL,
    llm_model          TEXT NOT NULL,
    prompt_version     TEXT NOT NULL,
    summary            TEXT NOT NULL,
    structured_context JSONB NOT NULL,
    domain_tags        TEXT[] NOT NULL DEFAULT '{}',
    generated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, chunk_sha, llm_model, prompt_version),
    FOREIGN KEY (tenant_id, repo_id, chunk_sha)
        REFERENCES rag_chunks(tenant_id, repo_id, chunk_sha) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rag_embeddings (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    chunk_sha          TEXT NOT NULL,
    model_id           TEXT NOT NULL,
    dimensions         INT  NOT NULL,
    embedding          halfvec NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, chunk_sha, model_id),
    FOREIGN KEY (tenant_id, repo_id, chunk_sha)
        REFERENCES rag_chunks(tenant_id, repo_id, chunk_sha) ON DELETE CASCADE
);

-- AD-8: Per-model partial HNSW indexes (NEVER share one HNSW index across two different models!)
CREATE INDEX IF NOT EXISTS idx_rag_embed_hnsw_nomic_code_768
    ON rag_embeddings
    USING hnsw ((embedding::halfvec(768)) halfvec_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE model_id = 'nomic-embed-code' AND dimensions = 768;

CREATE INDEX IF NOT EXISTS idx_rag_embed_hnsw_qwen3_embed_1024
    ON rag_embeddings
    USING hnsw ((embedding::halfvec(1024)) halfvec_cosine_ops)
    WITH (m = 16, ef_construction = 64)
    WHERE model_id = 'qwen3-embedding' AND dimensions = 1024;

-- ----------------------------------------------------------------------------
-- 8. Scoped Declarative Arch Rules & Violations (B6, M1: No Raw SQL from Repo)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rag_arch_rules (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    rule_id            TEXT NOT NULL,
    name               TEXT NOT NULL,
    severity           TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'error', 'blocker')),
    rule_dsl           JSONB NOT NULL,                -- declarative AST/DSL compiled safely by app core
    is_enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, rule_id),
    FOREIGN KEY (tenant_id, repo_id) REFERENCES rag_repositories(tenant_id, repo_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rag_arch_violations (
    tenant_id          TEXT NOT NULL,
    repo_id            TEXT NOT NULL,
    snapshot_id        TEXT NOT NULL,
    violation_id       BIGSERIAL,
    rule_id            TEXT NOT NULL,
    source_symbol_id   TEXT,
    target_symbol_id   TEXT,
    message            TEXT NOT NULL,
    evidence           JSONB NOT NULL DEFAULT '{}'::jsonb,
    detected_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, repo_id, snapshot_id, violation_id),
    FOREIGN KEY (tenant_id, repo_id, rule_id)
        REFERENCES rag_arch_rules(tenant_id, repo_id, rule_id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, repo_id, snapshot_id)
        REFERENCES rag_snapshots(tenant_id, repo_id, snapshot_id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- 9. Convenience View: Snapshot-Scoped Symbols (Zero Physical Duplication)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW rag_snapshot_nodes AS
SELECT
    sf.tenant_id,
    sf.repo_id,
    sf.snapshot_id,
    sf.rel_path,
    s.symbol_id,
    s.symbol_key,
    s.entity_type,
    s.name,
    s.qualified_name,
    s.signature,
    s.start_line,
    s.end_line,
    s.chunk_sha,
    s.confidence,
    s.metrics,
    s.attributes,
    s.search_tsv,
    fv.language,
    fv.file_category,
    fv.tier_reached
FROM rag_snapshot_files sf
JOIN rag_file_versions fv
  ON fv.tenant_id = sf.tenant_id AND fv.repo_id = sf.repo_id AND fv.file_version_id = sf.file_version_id
JOIN rag_file_symbols s
  ON s.tenant_id = sf.tenant_id AND s.repo_id = sf.repo_id AND s.file_version_id = sf.file_version_id;

-- ----------------------------------------------------------------------------
-- 10. Local Single-User Isolation Note (v2.1 Local-First Profile)
--     Multi-tenant RLS policies are intentionally omitted for local-only
--     developer usage. `tenant_id` (default 'local') and composite
--     (tenant_id, repo_id) PKs/FKs remain in place to keep local repositories
--     strictly isolated from one another without future schema rewrites.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 11. O(V+E) State-Aware Frontier BFS Blast Radius (Fixes B1, B4 & Sonnet AD-6)
--     - Guarantees single visit per node (linear time, zero exponential blowup)
--     - Respects propagation_dir ('to_source', 'to_target', 'both')
--     - Blocks interface sibling-bounce (IMPLEMENTS up -> never IMPLEMENTS down)
--     - Returns exact causal parent_symbol_id, via_edge_type, and truncation flag
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rag_bfs_blast_radius(
    p_tenant_id     TEXT,
    p_repo_id       TEXT,
    p_snapshot_id   TEXT,
    p_seed_ids      TEXT[],
    p_max_depth     INT DEFAULT 4,
    p_max_nodes     INT DEFAULT 500
)
RETURNS TABLE (
    symbol_id         TEXT,
    parent_symbol_id  TEXT,
    via_edge_type     TEXT,
    hop_depth         INT,
    min_confidence    TEXT,
    is_truncated      BOOLEAN
)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_depth          INT := 0;
    v_total_nodes    INT := 0;
    v_truncated      BOOLEAN := FALSE;
    v_frontier_count INT := 0;
BEGIN
    CREATE TEMP TABLE IF NOT EXISTS _rag_bfs_visited (
        symbol_id          TEXT PRIMARY KEY,
        parent_symbol_id   TEXT,
        via_edge_type      TEXT NOT NULL,
        hop_depth          INT  NOT NULL,
        min_confidence     TEXT NOT NULL,
        crossed_iface_up   BOOLEAN NOT NULL DEFAULT FALSE
    ) ON COMMIT DROP;
    TRUNCATE TABLE _rag_bfs_visited;

    INSERT INTO _rag_bfs_visited (symbol_id, parent_symbol_id, via_edge_type, hop_depth, min_confidence)
    SELECT DISTINCT s.symbol_id, NULL, 'SEED', 0, s.confidence
    FROM rag_file_symbols s
    WHERE s.tenant_id = p_tenant_id
      AND s.repo_id = p_repo_id
      AND s.symbol_id = ANY(p_seed_ids);

    GET DIAGNOSTICS v_frontier_count = ROW_COUNT;
    v_total_nodes := v_frontier_count;

    WHILE v_depth < p_max_depth AND v_frontier_count > 0 AND v_total_nodes < p_max_nodes LOOP
        WITH candidates AS (
            -- Direction 1: change propagates target -> source (e.g. CALLS, CONSUMES_EVENT, READS_CONFIG, CALLS_REMOTE)
            SELECT
                e.source_symbol_id AS next_id,
                v.symbol_id        AS parent_id,
                e.edge_type,
                e.confidence,
                v.crossed_iface_up AS next_crossed_iface_up
            FROM _rag_bfs_visited v
            JOIN rag_snapshot_edges e
              ON e.tenant_id = p_tenant_id AND e.repo_id = p_repo_id AND e.snapshot_id = p_snapshot_id
             AND e.target_symbol_id = v.symbol_id
            JOIN rag_edge_kinds k ON k.edge_type = e.edge_type
            WHERE v.hop_depth = v_depth
              AND (k.propagation_dir = 'to_source' OR (k.propagation_dir = 'both' AND NOT (k.is_interface_up AND v.crossed_iface_up)))

            UNION ALL

            -- Direction 2: change propagates source -> target (e.g. EXPOSES, PRODUCES_EVENT, WRITES_TABLE, IMPLEMENTS up)
            SELECT
                e.target_symbol_id AS next_id,
                v.symbol_id        AS parent_id,
                e.edge_type,
                e.confidence,
                (v.crossed_iface_up OR k.is_interface_up) AS next_crossed_iface_up
            FROM _rag_bfs_visited v
            JOIN rag_snapshot_edges e
              ON e.tenant_id = p_tenant_id AND e.repo_id = p_repo_id AND e.snapshot_id = p_snapshot_id
             AND e.source_symbol_id = v.symbol_id
            JOIN rag_edge_kinds k ON k.edge_type = e.edge_type
            WHERE v.hop_depth = v_depth
              AND k.propagation_dir IN ('to_target', 'both')
        ),
        deduped AS (
            SELECT DISTINCT ON (c.next_id)
                c.next_id, c.parent_id, c.edge_type, c.confidence, c.next_crossed_iface_up
            FROM candidates c
            LEFT JOIN _rag_bfs_visited existing ON existing.symbol_id = c.next_id
            WHERE existing.symbol_id IS NULL
            ORDER BY c.next_id, c.edge_type
            LIMIT GREATEST(0, p_max_nodes - v_total_nodes + 1)
        )
        INSERT INTO _rag_bfs_visited (symbol_id, parent_symbol_id, via_edge_type, hop_depth, min_confidence, crossed_iface_up)
        SELECT d.next_id, d.parent_id, d.edge_type, v_depth + 1, d.confidence, d.next_crossed_iface_up
        FROM deduped d
        LIMIT GREATEST(0, p_max_nodes - v_total_nodes);

        GET DIAGNOSTICS v_frontier_count = ROW_COUNT;
        v_total_nodes := v_total_nodes + v_frontier_count;
        v_depth := v_depth + 1;

        IF v_total_nodes >= p_max_nodes THEN
            v_truncated := TRUE;
        END IF;
    END LOOP;

    RETURN QUERY
    SELECT v.symbol_id, v.parent_symbol_id, v.via_edge_type, v.hop_depth, v.min_confidence, v_truncated
    FROM _rag_bfs_visited v
    ORDER BY v.hop_depth ASC, v.symbol_id ASC;
END;
$$;
```

---

## 🧩 6. Core TypeScript Contracts (Modular, Machine-Scoped & Capability-Aware)

Contracts live under `src/interfaces/rag/` (strictly zero runtime code, zero `vscode` imports):

```typescript
// Key v2 additions beyond BMAD-RAG-PG-002 (src/interfaces/rag/rag-v2-contracts.interface.ts)

export type RagStorageTier = 'pglite' | 'postgres-local';
export type RagAnalyzerTier = 0 | 1 | 2 | 3 | 4;
export type RagDatabaseRuntimeState = 'unconfigured' | 'stopped' | 'starting' | 'running' | 'restarting' | 'stopping' | 'error';

/** Explicit scope carried by every repository call and every MCP tool request (AD-12). */
export interface RagRequestScope {
  readonly tenantId: string;
  readonly repoId: string;
  readonly snapshotId?: string;
  readonly branchName?: string;
  readonly ownerId?: string;
}

/** Zero-trust freshness metadata attached to every MCP and Console response. */
export interface RagFreshnessEnvelope {
  readonly snapshotId: string;
  readonly branchName: string;
  readonly commitSha: string;
  readonly isDirtyOverlay: boolean;
  readonly staleFiles: readonly { readonly relPath: string; readonly reason: 'modified_since_snapshot' | 'unindexed' }[];
  readonly languageTiers: Readonly<Record<string, { readonly tierReached: RagAnalyzerTier; readonly isTier2Stale: boolean; readonly unresolvedCalls: number }>>;
}

/** Analyzer capability declaration preventing unconsented build execution (AD-7). */
export interface RagAnalyzerCapabilities {
  readonly id: string;
  readonly version: string;
  readonly tier: RagAnalyzerTier;
  readonly languages: readonly string[];
  readonly scope: 'per-file' | 'whole-project';
  readonly executesProjectCode: boolean;          // TRUE for scip-java -> requires Workspace Trust + consent
  readonly requiresNetwork: boolean;
  readonly pinnedSha256?: string;                 // Mandatory for external binaries
}

/** Pluggable Analyzer SPI supporting both incremental per-file and whole-project tiers. */
export interface IRagAnalyzerPlugin {
  readonly capabilities: RagAnalyzerCapabilities;
  checkAvailability(): Promise<{ readonly isAvailable: boolean; readonly detail?: string }>;
  analyze(request: {
    readonly scope: RagRequestScope;
    readonly stagingRoot: string;                 // Always redacted/filtered shadow tree for external tools
    readonly targetRelPaths?: readonly string[];
  }): Promise<{
    readonly symbols: readonly Record<string, unknown>[];
    readonly edges: readonly Record<string, unknown>[];
    readonly coverageGaps: readonly { readonly relPath: string; readonly reason: string }[];
  }>;
}

/** Machine-scoped DB lifecycle & config contract (Dashboard & Tower Floor 1; zero workspace hijacking). */
export interface RagDatabaseConfigUpdateRequest {
  readonly tier: RagStorageTier;
  readonly dataLocation: string;                  // Machine-scoped path (default: globalStorageUri/rag-pgdata)
  readonly host?: string;
  readonly port?: number;
  readonly databaseName?: string;
  readonly username?: string;
  readonly password?: string;                     // Write-only -> VS Code SecretStorage (never settings.json)
  readonly authMode?: 'secret-password';
  readonly tenantId: string;
  readonly dockerImage?: string;
  readonly shouldRestartAfterSave?: boolean;
}

export interface IRagDatabaseLifecycleService {
  getStatus(): Promise<{
    readonly tier: RagStorageTier;
    readonly state: RagDatabaseRuntimeState;
    readonly dataLocation: string;
    readonly host?: string;
    readonly port?: number;
    readonly databaseName?: string;
    readonly username?: string;
    readonly hasStoredSecret: boolean;
    readonly pgVersion?: string;
    readonly hasPgvector: boolean;
    readonly hasTrgm: boolean;
    readonly diskUsageBytes?: number;
    readonly lastError?: string;
  }>;
  start(): Promise<void>;
  restart(): Promise<void>;
  stop(): Promise<void>;
  testConnection(candidate?: RagDatabaseConfigUpdateRequest): Promise<{ readonly isHealthy: boolean; readonly latencyMs: number; readonly error?: string }>;
  updateMachineScopedConfig(request: RagDatabaseConfigUpdateRequest): Promise<void>;
}

/** Future Epic 8 Cytoscape.js Graph RAG Projection Contract. */
export interface IRagGraphProjectionAdapter {
  projectSubgraph(request: {
    readonly scope: RagRequestScope;
    readonly seedSymbolIds: readonly string[];
    readonly maxDepth: number;
    readonly maxNodes: number;                    // Hard cap <= 250
  }): Promise<{
    readonly layoutHint: 'dagre' | 'fcose' | 'concentric';
    readonly isTruncated: boolean;
    readonly elements: {
      readonly nodes: readonly { readonly data: Record<string, unknown> }[];
      readonly edges: readonly { readonly data: Record<string, unknown> }[];
    };
  }>;
}

/** AI Chat Local-LLM <-> Local RAG MCP Auto-Context Retrieval Contracts. */
export interface RagRetrievedFileCandidate {
  readonly relPath: string;
  readonly absPath: string;
  readonly reason: string;
  readonly matchedSymbols: readonly string[];
  readonly lineRanges?: readonly { readonly startLine: number; readonly endLine: number }[];
  readonly estimatedTokens: number;
  readonly confidence: 'high' | 'medium' | 'low';
  readonly isStale: boolean;
}

export interface RagAiChatContextRetrievalRequest {
  readonly scope: RagRequestScope;
  readonly expectedPrompt: string;
  readonly contextHint?: string;
  readonly localTargetId: string;                 // Existing targets.yaml local provider (ollama / openai-compatible)
  readonly localModelId?: string;
  readonly maxIterations?: number;                // Hard cap <= 5 MCP tool turns
  readonly maxWallClockMs?: number;               // Hard cap <= 25000 ms
  readonly maxFiles?: number;                     // Hard cap <= 25 files
  readonly tokenBudget?: number;
}

export interface RagAiChatContextRetrievalResult {
  readonly files: readonly RagRetrievedFileCandidate[];
  readonly toolCallsExecuted: readonly { readonly toolName: string; readonly durationMs: number }[];
  readonly freshness: RagFreshnessEnvelope;
  readonly unresolvedGaps: readonly string[];
  readonly durationMs: number;
}
```

---

## 🔌 7. Hardened Official MCP SDK v2 Contract

- **SDK Mandate (AD-13):** Build exclusively on `@modelcontextprotocol/server` (v2) — **never hand-roll JSON-RPC framing**.
- **Protocol Matrix:** Target `2026-07-28` (`server/discover`, `Mcp-Method`/`Mcp-Name`, `resultType`, `tools/list` cache hints) with a compatibility test against `2025-11-25` local clients (Copilot, Claude Code, Cursor, Gemini CLI, and AI Chat's built-in local LLM retriever).
- **Zero-Trust Security Envelope:**
  1. Every tool accepts optional `repo_id` and `snapshot_id` (AD-12); ambiguous multi-repo workspaces fail closed rather than guessing.
  2. Every snippet returned by `rag_get_code_snippet` is served **exclusively from redacted `rag_chunks`**, stripped of zero-width Unicode smuggling, and wrapped in a randomized per-response boundary nonce (`<rag_untrusted_source nonce="...">...</rag_untrusted_source>`).
  3. Every response attaches `RagFreshnessEnvelope` (`stale_files` + per-language tier coverage).
  4. **Local `stdio` transport is the default** (zero open TCP ports). Optional loopback Streamable HTTP (`127.0.0.1` + `Origin` validation + ephemeral token) is deferred unless a local tool requires HTTP.
  5. Read-only by default (`rag_trigger_incremental_sync` gated behind opt-in setting).

| # | Canonical MCP Tool | Scope & Budgets | Purpose |
| :-- | :--- | :--- | :--- |
| 1 | `rag_check_freshness` | `repo_id?`, `branch?` | Tier coverage per language, T2 staleness, unresolved calls, DB state, commit drift. |
| 2 | `rag_hybrid_search` | `repo_id?`, `snapshot_id?`, `max_tokens` | Lexical `tsvector` + Graph Centrality (Epic 1+) + Per-Model `halfvec` HNSW (Epic 6). |
| 3 | `rag_blast_radius` | `repo_id?`, `snapshot_id?`, `max_depth <= 6`, `max_nodes <= 500`, `max_tokens` | Executes `rag_bfs_blast_radius()` across code, configs, REST `EXPOSES`/`CALLS_REMOTE`, Kafka, SQL, and tests. |
| 4 | `rag_trace_call_path` | `repo_id?`, `snapshot_id?`, `max_hops <= 8` | Shortest bounded causal path between two symbols/endpoints/configs. |
| 5 | `rag_get_code_snippet` | `repo_id?`, `snapshot_id?`, `targets[1..15]` | Redacted `rag_chunks` excerpts with `file:start-end` citations & prompt-injection nonce fence. |
| 6 | `rag_get_architecture_map` | `repo_id?`, `snapshot_id?`, `max_tokens` | Deterministic Leiden `rag_communities`, god-nodes, bridge chokepoints, and snapshot drift. |
| 7 | `rag_affected_tests` | `repo_id?`, `git_diff_base_ref?`, `seed_symbol_ids?` | Minimal prioritized tests combining static `TESTS` edges + T4 JaCoCo/LCOV/coverage.py evidence. |
| 8 | `rag_query_arch_rules` | `repo_id?`, `snapshot_id?`, `severity_min?` | Declarative JQAssistant-parity fitness checks (compiled parameterized read-only SQL). |
| 9 | `rag_trigger_incremental_sync` | `repo_id?`, `include_dirty_overlay?` | Opt-in write trigger (`allowWriteTriggers: false` default) running Git watermark sync. |

### 7.1 AI Chat Auto-Context Retrieval Flow (Local LLM ↔ Local MCP Server)

To eliminate manual file hunting before sending a prompt in the **AI Chat** tab, AI Chat exposes a **`Find Needed Files (RAG)`** action (and optional pre-send check) powered by a **local LLM** (reusing existing `OllamaProvider` / `OpenAiCompatibleProvider` targets in `targets.yaml`) acting as an MCP client against the local `stdio` RAG MCP server:

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant ChatUI as AI Chat Tab (References)
    participant Host as AiChatHandler (Host)
    participant LocalLLM as Local LLM (Ollama / Local API)
    participant McpSrv as Local RAG MCP Server (stdio)
    participant IndexSvc as PGlite Index Service

    Dev->>ChatUI: Write <expected> & click "Find Needed Files (RAG)"
    ChatUI->>Host: aiChatRetrieveRagFiles { expectedPrompt, localTargetId, tokenBudget }
    Host->>McpSrv: Connect local stdio MCP client (read-only tools allowlist)
    loop Bounded loop (<= 5 turns, <= 25s)
        Host->>LocalLLM: Task prompt + tool schemas (rag_hybrid_search, rag_blast_radius, rag_affected_tests, rag_get_code_snippet, rag_check_freshness)
        LocalLLM-->>Host: Tool call(s)
        Host->>McpSrv: Execute read-only tool (repo_id, branch snapshot)
        McpSrv->>IndexSvc: IPC query (redacted rag_chunks + freshness envelope)
        IndexSvc-->>McpSrv: Results + stale_files + nonce quarantine
        McpSrv-->>Host: Tool response
    end
    LocalLLM-->>Host: Structured JSON file manifest { relPath, reason, symbols, confidence }
    Host->>Host: Validate every path via PathResolverService (workspace boundary, exists, no secret/ignored files)
    Host-->>ChatUI: RagAiChatContextRetrievalResult (attach chips with source='rag-mcp')
    Dev->>ChatUI: Review / toggle chips & click Send (Gemini / Copilot / Claude / Local LLM)
```

**Guardrails for the AI Chat ↔ Local MCP loop:**
- **Read-only tool allowlist:** Retriever only sees read-only tools (`rag_check_freshness`, `rag_hybrid_search`, `rag_blast_radius`, `rag_trace_call_path`, `rag_get_code_snippet`, `rag_affected_tests`). `rag_trigger_incremental_sync` is never exposed to the retriever loop.
- **Zero silent overwrite / human review first:** Candidate files are attached to `AI Chat → References → External Files` with `source: 'rag-mcp'`, rationale tooltip (`reason` + matched symbols + staleness badge), and live Pre-flight Context Budget check — the user can uncheck any file before sending.
- **Model-scoped Ollama lease:** Unloading the retriever model (`keep_alive: 0`) targets only the retriever model ID so it never evicts a different model loaded for the main AI Chat conversation.
- **Hard budgets & graceful fallback:** `maxIterations <= 5`, `maxWallClockMs <= 25000`, `maxFiles <= 25`; if the local LLM or RAG index is unavailable, AI Chat reports the exact missing prerequisite cleanly without falling back to synthetic paths.
- **Existing codebase reuse:** Attaches directly through the existing `AiChatExternalFileRef` pipeline (`source: 'rag-mcp'` added alongside `'disk' | 'active-editor' | 'open-tabs' | 'git-diff' | 'missing-files' | 'latest-export'`).

---

## 🛡️ 8. Security, Operations, Packaging & Governance

### 8.1 Hardened Threat Matrix

| Threat | Priority | Concrete Control in v2 | Verification Gate |
| :--- | :---: | :--- | :--- |
| Build-executing analyzer (`scip-java`) runs hostile repo code | **P0** | Manual local opt-in only; requires VS Code `workspace.isTrusted === true` + explicit consent modal showing exact command (no `clean` by default). | Untrusted workspace negative test |
| Secret leaks via snippet, summary, log, or external analyzer | **P0** | Shared `rag-redaction-rules.json` + Shannon entropy detector; length-preserving redaction into `rag_chunks`; redacted shadow worktree; fail-closed on redactor error. | Seeded-secret corpus across every exit |
| Repo `.rag/arch-rules.yaml` injects arbitrary SQL | **P1** | Zero raw SQL accepted; declarative YAML DSL compiled to allow-listed parameterized queries under read-only DB role + `statement_timeout = 3000ms`. | Hostile rule fuzz test |
| Untrusted workspace redirects DB host / container image | **P1** | All DB connection/lifecycle settings restricted to `ConfigurationTarget.Global` (machine scope); Docker Compose generated only in `globalStorageUri/rag-docker/`. | Workspace settings override rejection test |
| Prompt injection via repo comments over MCP | **P1** | Read-only default + Unicode smuggling strip + per-response randomized `<rag_untrusted_source nonce="...">` quarantine fence. | Prompt-injection fixture test |
| PGlite silent write corruption / Extension Host freeze | **P0** | Isolated Index Service child process + exclusive OS lock + stale-PID recovery; zero SQL on Host thread. | Dual-process lock test + 10ms event-loop lag test |
| Local LLM retriever returns traversal / secret / non-existent file | **P1** | Validate every returned `relPath` via `PathResolverService` (inside workspace root, regular file, respects `.gitignore`/`.aiexclude`/`.copilotignore`), cap `<= 25` files. | Adversarial retriever output test |
| Tampered analyzer binary / runtime download | **P1** | Pinned versions + SHA-256 checksum verification; zero runtime `npx --yes` or unpinned `uvx`. | Checksum-mismatch abort test |

### 8.2 Packaging & Runtime Strategy (Single Local Lean VSIX)
- **Single Local Lean VSIX (< 8 MB):** Keeps `.vscodeignore` strict (air-gapped enterprise CI bundle dropped per Decision 10.1.4). On first RAG enablement in the Diagnostics/Tower panel, downloads pinned, SHA-256 verified runtime sidecar (`@electric-sql/pglite` + `web-tree-sitter` official grammars) into `context.globalStorageUri/rag-runtime/<version>/`.
- **Multi-Entry Webpack Output:** Builds `dist/extension.js`, `dist/rag-index-service.js`, and `dist/rag-mcp-stdio.js` cleanly within the single VSIX.
- **Snapshot GC & Compaction:** Retains last `N = 5` commit snapshots per branch + active dirty overlay + pinned releases; sweeps orphaned `rag_file_versions`/`rag_chunks`; triggers HNSW reindex/compaction when dead vector ratio exceeds `25%`.

### 8.3 Service Level Objectives & Local Diagnostics

| Metric (100k-node repo) | Target | Telemetry Surface |
| :--- | :---: | :--- |
| Extension Host event-loop block from RAG | **0 ms** *(strictly < 50 ms IPC)* | Local Diagnostics panel / Output channel |
| Hybrid search p95 latency | **< 400 ms** | Local Diagnostics metrics |
| Blast radius (depth 4, max 500 nodes) p95 | **< 500 ms** | Local Diagnostics metrics |
| Incremental T1 syntax sync (50 files) | **< 8 s** | Local Diagnostics metrics |
| Single-file strict micro-sync | **< 200 ms** | Freshness envelope metrics |
| AI Chat auto-retrieval (local LLM + MCP) | **≤ 5 turns • ≤ 25 s • ≤ 25 files** | AI Chat Terminal log + status bar |
| Extractor Precision / Recall (Golden Corpus) | **T2 ≥ 0.95 / 0.95 • T1 ≥ 0.90 / 0.65** | Local `npm test` suite |
| Retrieval Eval (MRR@5 & Token Reduction) | **MRR@5 ≥ 0.80 • ≥ 50% token reduction vs. grep** | Local `npm run rag:eval` script |

---

## 🚀 9. Re-Sequenced Executable Roadmap (Prove → Walking Skeleton → Scale)

| Epic | Scope & Key Deliverables | Hard Exit Gate (Must Pass Before Next Epic) |
| :--- | :--- | :--- |
| **Epic 0: Prove & Harness** | 1. Raise `engines.vscode` to `^1.151.0` (Node 20+; verified local Node v24.18.0, Volta 2.0.2, NPM 11.16.0).<br>2. Isolated Index Service child process + exclusive OS lock + IPC socket.<br>3. Execute local `001_init_canonical_rag_v2.sql` + `rag_bfs_blast_radius()` on `PGlite` (PG 19 WASM).<br>4. Configure flat `eslint.config.mjs`, `npm run lint`, Vitest/Node `*.spec.ts` runner, webpack multi-entry, and single Lean VSIX sidecar config.<br>5. Build local **Golden Corpus v0** (Java/TS/TSX/JS/Python + seeded secrets + Kafka/REST cross-service case). | Second writer refused cleanly; Host 10 ms timer has 0 missed ticks during heavy query; `rag_bfs_blast_radius` runs in < 20 ms at depth 5; Lean VSIX boots `PGlite` locally; `npm run lint` + `npm test` green. |
| **Epic 1: Walking Skeleton (TS/TSX/JS + MCP)** | T0 Inventory + T1 `web-tree-sitter` (TS/TSX/JS) + Content-Addressed Snapshots + Shared Length-Preserving Redaction (`rag_chunks`) + Official MCP SDK v2 (`rag_check_freshness`, `rag_hybrid_search` lexical+graph, `rag_get_code_snippet` with nonce quarantine & freshness envelope). | Coding agent receives redacted, cited, freshness-verified answers on `vscode-file-exporter` itself with zero secret leakage. |
| **Epic 2: Polyglot Coverage, LSP & Local Opt-In T2 SCIP** | T1 Java & Python; optional `redhat.java` LSP symbol/reference adapter; local opt-in T2 SCIP (`scip-typescript` on staging copy, `scip-python` + T1 scopes, manual `scip-java` behind Workspace Trust + consent modal, JDK 23 LTS note); Dual-Anchor `rag_symbol_aliases` merge; Leiden `rag_communities`. | Golden Corpus Precision/Recall floors pass across all 5 languages; zero overload crashes; T1→T2 merge creates 0 duplicate nodes. |
| **Epic 3: Cross-Language Blast Radius & Local Test Evidence** | T3 Protocol & Framework extractors (Spring, Express/FastAPI, OpenAPI, Kafka, Config `@Value`/`process.env`, SQL, Mermaid `.mmd`); `EXPOSES` edge; local T4 JaCoCo/LCOV/`coverage.py` import; `rag_blast_radius`, `rag_trace_call_path`, `rag_affected_tests`, `rag_get_architecture_map`. | End-to-end YAML Kafka topic → Java producer → Python consumer → test case AND Java handler → `EXPOSES` → TS `fetch` pass < 500 ms with zero sibling bounce. |
| **Epic 4: Hardened Local MCP, Git Watermark Sync & Arch Rules** | Commit-to-commit `git diff --name-status -M -C -z` + Merkle fallback + sub-200ms micro-sync; Snapshot GC & compaction; Declarative `.rag/arch-rules.yaml` DSL compiler (`rag_query_arch_rules`); MCP `2026-07-28` + `2025-11-25` `stdio` compatibility tests. | Hostile arch-rule fuzz test, secret exit corpus, repo scope isolation, and `PathResolverService` validation suites pass 100%. |
| **Epic 5: VS Code Control Plane, DB Lifecycle & AI Chat MCP Retriever** | Machine-scoped `RagDatabaseLifecycleService` (`Start`/`Restart`/`Stop`/data-location for `PGlite` + optional local Docker PG); RAG Main Tab (**Dashboard & DB Controls** + **Diagnostics/Installation Tower** + **Split-Pane Query Console**); Status Bar; **AI Chat `Find Needed Files (RAG)`** calling a local LLM (Ollama / OpenAI-compatible) ↔ local `stdio` MCP server to populate `AI Chat → References → External Files` (`source: 'rag-mcp'`, rationale tooltips, freshness badges, pre-flight token budget); Export Anonymizer sync. | Extension Development Host verifies full DB lifecycle, theme parity (`Calm`/`Pastel`/`Classic`), zero Host blocking, and end-to-end AI Chat auto-retrieval returning validated workspace files. |
| **Epic 6: Local Semantics, Per-Model Vectors & Local Eval** | Per-model partial HNSW indexes (`nomic-embed-code`, `qwen3-embedding`); Zero-Ollama ONNX int8 embedding option + Model-Scoped Ollama lease (`keep_alive: 0` only for RAG models); cross-platform CPU/RAM resource governor; bottom-up AST-hash-deduped summaries; local `npm run rag:eval` retrieval benchmark. | Hybrid (Vector + BM25 + Graph) measurably beats lexical+graph alone on `npm run rag:eval` (MRR@5 ≥ 0.80) without evicting AI Chat Ollama models. |
| **Epic 7: *(Parked / Out of Scope in v2.1)*** | *Enterprise managed PostgreSQL (AWS RDS / Aiven), multi-tenant RLS, FedID/OIDC, shared CI baselines, Datadog/OTel dashboards — removed per Decision 10.1.1 (local-only developer usage).* | *Not applicable unless team sharing is requested later.* |
| **Epic 8 (Future): Interactive Graph RAG with Cytoscape.js** | `rag-cytoscape-builder.util.ts` (`IRagGraphProjectionAdapter`, ≤ 250 node cap) + bundled offline Cytoscape.js Webview canvas with concern color legend, double-click neighbor expansion, semantic inspector, and lasso-to-AI-Chat bridge. | Activated upon confirmed user demand; renders 150-node blast radius at 60 FPS with zero CSP violations. |

---

## 🏁 10. Owner Decisions & Epic 0 Launch Readiness

### 10.1 Locked Local-First Decisions & Verified Toolchain (2026-12-29)
1. **Local Database Core (`PGlite` Kept):** **Confirmed local-only** (scoped per developer branch/workspace — zero shared Enterprise PostgreSQL, zero CI baselines, zero multi-tenant RLS). **`PGlite` (PG 19 WASM)** is retained as primary engine so Section 5's PostgreSQL DDL (`pgvector`, `pg_trgm`, `tsvector`, `rag_bfs_blast_radius()`) runs directly on disk with optional local Docker PG 17/18.
2. **Minimum VS Code / Node Floor:** Raise `engines.vscode` to **`^1.151.0`** (latest stable VS Code as of December 2026) and Node 20+ baseline. Verified local developer toolchain:
   - **OS:** macOS `26.7.3` (`aarch64`, `Europe/Paris`)
   - **Node / Tooling:** Volta `2.0.2`, Node `v24.18.0`, NPM `11.16.0`
   - **Java / Maven:** Eclipse Adoptium JDK `23.0.1` (`23.0.1-tem`), Apache Maven `3.10.3`
3. **Java T2 SCIP Policy:** **Local opt-in only** (manual command behind `workspace.isTrusted === true` + explicit consent modal, avoiding `clean` by default), paired with T1 `web-tree-sitter` and an optional **`redhat.java` LSP adapter**. *(Note: JDK 23.0.1 is non-LTS; `scip-java` targets the 3 most recent Java LTS releases, so prefer the LSP adapter or an LTS JDK if `scip-java` hits compiler API incompatibilities.)*
4. **VSIX Distribution Mode:** **Single Local Lean VSIX** (lazy SHA-256 verified sidecar download into `globalStorageUri/rag-runtime/<version>/`), dropping the air-gapped CI build target.
5. **AI Chat RAG Integration (Mandatory):** Expose the local `stdio` RAG MCP server to a **local LLM** (Ollama / OpenAI-compatible target) invoked from AI Chat to autonomously find, verify, and attach needed files (`source: 'rag-mcp'`) into `AI Chat → References → External Files` before sending prompts.

### 10.2 Ready-to-Paste Kickoff Prompt for Epic 0 (Spike, Test Harness & Proven Core)

```text
<context>
Repository: vscode-file-exporter (flat eslint.config.mjs, webpack.config.js, .vscodeignore, TypeScript strict; VS Code ^1.151.0, Node 20+ [local v24.18.0], Volta 2.0.2, NPM 11.16.0).
Master Plan: docs/plans/rag-integration-master-plan-v2.md (BMAD-RAG-PG-004 v2.1 Local-First — Sections 2, 4, 5, 6, 7.1, 8, 9).

MANDATORY INVARIANTS (NON-NEGOTIABLE):
- Local-only single-writer isolated child process for PGlite with OS exclusive file lock (zero SQL on Extension Host thread; zero CI/multi-tenant RLS overhead).
- Zero `vscode` imports inside `src/interfaces/rag/**`, `src/services/rag/**`, `src/rag-service/**`, or `src/mcp/**`.
- Flat `eslint.config.mjs` (never create `.eslintrc.json`).
- Single Lean VSIX packaging (no air-gapped offline CI target).
- Real verification only: never substitute synthetic/mocked data when an analyzer or query fails.
</context>

<expected>
Execute Epic 0 — Foundation Proof & Engineering Harness:
1. Inspect `package.json`, `eslint.config.mjs`, `webpack.config.js`, and `.vscodeignore`.
2. Update `engines.vscode` to `^1.151.0`, add `npm run lint` (wired to flat `eslint.config.mjs` with Section 4.2 `ragEnterpriseRules`), and add a TypeScript `*.spec.ts` test runner (`vitest` or Node native test runner) integrated into `npm test`.
3. Create `src/services/rag/storage/migrations/001_init_canonical_rag_v2.sql` (Section 5 local-first DDL including content-addressed tables, composite FKs, and `rag_bfs_blast_radius()` — no multi-tenant RLS policy loop).
4. Build the minimal isolated `src/rag-service/index-service.entry.ts` proof-of-concept child process that:
   - Acquires an exclusive OS lockfile with stale-PID recovery before opening PGlite.
   - Runs `001_init_canonical_rag_v2.sql` idempotently.
   - Exposes a local IPC health + query endpoint (ready for Epic 1 stdio MCP & Epic 5 AI Chat local-LLM file retrieval).
5. Write and run automated Epic 0 verification tests proving:
   - (a) Second writer process is cleanly rejected with `RagLockError` (zero silent corruption).
   - (b) Host event-loop 10 ms timer experiences zero stalls during a heavy query in the child process.
   - (c) `rag_bfs_blast_radius()` passes the cross-service Kafka (`config -> Java producer -> topic -> Python consumer -> test`) and REST (`Java handler -> EXPOSES -> endpoint -> TS fetch`) fixtures in < 20 ms without sibling-interface bounce.
   - (d) Java method overloads ingest without unique-key collision via Dual-Anchor identity.
</expected>

<output>
If `package.json`, `eslint.config.mjs`, `webpack.config.js`, or `.vscodeignore` are not yet in context, list their exact relative paths first (one per line). Otherwise, deliver a clean unified git diff patch and a Conventional Commit message (`feat(rag): bootstrap Epic 0 isolated PGlite service, v2 DDL, and lint/test harness`).
</output>
