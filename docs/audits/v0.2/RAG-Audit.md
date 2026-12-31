# 🔍 Zero-Concession Audit — Local RAG Architecture, Ollama Semantic Enrichment & External Tool Evolutivity (`vscode-file-exporter`)

> **Audit Scope:** As-built codebase (`v3.3.1` — `src/services/rag/**`, `src/mcp/**`, `src/handlers/rag*.ts`, `src/interfaces/rag/**`, `tools/graphify/**`) evaluated against BMAD v6.12 architectural governance, zero-egress security invariants, and the 2026 Open-Source Code-RAG landscape (`Graphify`, `code-graph-rag`, `codebase-memory-mcp`, `code-review-graph`, `CocoIndex`, `CodeGraphContext`, `LatticeDB`/`HelixDB`, and general RAG frameworks).
> **Audit Stance:** Zero concession. Claims in historical master plans (`BMAD-RAG-PG-002`, `v5`) are explicitly separated from verified executable code.

---

## 🎯 Executive Verdict & Audit Scorecard

The shipped RAG subsystem in `vscode-file-exporter` is a **genuinely solid, local-first, deterministic PostgreSQL 19 + pgvector code-and-contract knowledge engine**. Its security hygiene (mandatory redaction gate, bounded anti-ReDoS regexes, nonce-fenced prompt quarantine, staging-copy compiler execution, read-only MCP default, loopback-only Ollama checks) is markedly stronger than most 2026 open-source code-graph tools.

**However, audited with zero concessions against your three core questions, the verdict is mixed:**

| Audit Dimension | Verdict | Score | Ground-Truth Finding (As-Built Code) |
| :--- | :--- | :---: | :--- |
| **1. Core RAG & Cross-Source Impact** | **Strong (Production-Ready for 5 Languages)** | **8.0 / 10** | Content-addressed PG 19 schemas (`src_*`), `REPEATABLE READ` cross-source BFS (`impact.ts`, 7 ms p95 at depth 4), strong T3 framework/HTTP/Kafka/SQL/K8s/TF contract linking, 9 clean MCP SDK v2 tools. |
| **2. Local Ollama Semantic Enrichment** | **Partial / Under-Leveraged** | **4.5 / 10** | **Yes, it exists** (`summary.service.ts`), opt-in only (`filesExporter.rag.summaries`, default `false`). However, it produces **flat 1–2 sentence prose only**, conflates classes and methods, has **no package/module tier**, is **never returned to agents or UI** (embedding-only), showed **no statistically significant ranking gain** on U4 eval, and lacks OS CPU/RAM throttling. |
| **3. Evolutivity for External Tools (`Graphify`, `code-graph-rag`, etc.)** | **FAIL — Closed / Hardcoded Pipeline** | **3.0 / 10** | **Not evolutive today.** Despite a signed "Build or Reuse" ADR envisioning external graph import at confidence `1`, there is **zero plugin SPI**, hardcoded `AnalyzerName` (`scip-typescript \| scip-python \| scip-java`), hardcoded `LANGUAGES` map, SCIP-coupled `bindRun()`, no external MCP client federation, and orphaned `tools/graphify/*` scripts with zero integration. |
| **4. Retrieval Accuracy & Local Retriever** | **Defect Found (High Severity)** | **5.5 / 10** | Hybrid RRF + `halfvec` HNSW works in `rag_search`, **but `retriever-tools.service.ts` silently drops `embedding`** inside the local LLM retriever's `search` tool (forcing lexical-only agent search). `nearestSql()` lacks `hnsw.iterative_scan`, and `embed()` silently truncates chunks > model context. |
| **5. Security & Operational Hardening** | **Good with 2 Post-Freeze Regressions** | **7.0 / 10** | Strong redaction/quarantine/staging isolation, **but** post-freeze `127.0.0.1:54329` TCP login grants **PostgreSQL superuser** access (not a read-only role), redaction lacks Shannon entropy detection, and there is no file-watcher / git-hook auto-sync. |

---

## ⚙️ How the RAG Process Actually Works Today (As-Built Code Analysis)

Ignore the earlier aspirational master plans (`PGlite`, `IRagExtractorPlugin`, `rag_semantic_contexts JSONB`, `Cytoscape.js` canvas). Below is what **actually executes** in the repository today.

### 1. Storage & Isolation Model (`src/services/rag/server/`, `schema/`)
* **Engine:** Dedicated local **PostgreSQL 19 + `pgvector` + `pg_trgm`** instance managed via `PgCtlServerController` (`initdb`, `pg_ctl start/stop/restart`, Unix socket in `~/.vfe-rag/s`, data in `~/.vfe-rag/pg19/data`, macOS/Linux only).
* **Dual Connectivity:** Extension Host, Sync Worker, and MCP Server connect over a **Unix domain socket (`peer` auth)**. Since `v3.3.0`, an optional `127.0.0.1:54329` TCP listener with `scram-sha-256` password (`.vfe-rag-password`, `0600`) allows external DB tools to connect.
* **Multi-Source Schema Layout:** One database per workspace (`rag_<slug>_<8hex>`), shared `rag_catalog` (`sources`, `modules`, `link_kinds`, `metadata`), and **one isolated schema per indexed source** (`src_<slug>_<8hex>`) for the workspace and each user-approved external repository (`.vscode/files-exporter.rag.json`, strictly read-only).
* **Content-Addressed Tables (`source.sql`):**
  * `units` (keyed by `unit_id = sha256(source_id, rel_path, content_sha, fingerprint)`), `symbols` (anchored on `(unit_id, kind, name, name_line, name_col)`), `symbol_chunks` (ordered multi-chunk mapping for bodies > 32,000 chars), `chunks` (redacted text + `tsvector` GIN), `defs` (provided keys), `links` (consumed/provided edges with `confidence 0..5` and optional `run_id`), `snapshots` + `snapshot_units` + `snapshot_active_runs` + `live_runs` view, `chunk_summaries`, and `chunk_embeddings` (`halfvec`).

### 2. Five-Tier Extraction & Sync Pipeline (`sync.service.ts`, `rag-worker.ts`)
Sync runs inside a **detached Node.js child process** (`rag-worker.ts`) so it never blocks the VS Code Extension Host, survives closing VS Code, and can be killed via PID (`Stop` button).

1. **T0 — Inventory & Incremental Gate (`inventory.service.ts`, `sync.service.ts`):**
   * Enumerates files respecting `.gitignore`/`.ragignore` (never reads `.env`, skips `*.min.js` and NUL-byte binaries).
   * Detects monorepo modules from `pom.xml`, Gradle (`settings.gradle` + build files), `package.json` workspaces, `pyproject.toml`, and `tsconfig.json` references.
   * Reuses unchanged files via `(mtime_ms, size_bytes, fingerprint)` where `fingerprint` hashes `ANALYZER_VERSION` (`'t3-4'`), `REDACTION_RULESET_SHA`, package/module metadata, and Python root layout.
2. **T1 — Mandatory Syntax AST (`analyzers/analyzer.service.ts`):**
   * Runs `web-tree-sitter` WASM grammars for **5 languages only**: TypeScript, TSX, JavaScript, Java, and Python.
   * Extracts classes, methods, functions, imports, calls, inheritance, and test markers (`isTestPath` rewrites `CALLS`/`IMPORTS`/`USES_TYPE`/`CALLS_REMOTE` to `TESTS`).
3. **T3 — Framework, Contract & Infra Linking (`analyzers/document.analyzer.ts`, `infra.analyzer.ts`, `spring.analyzer.ts`, `web-ts.analyzer.ts`, `web-python.analyzer.ts`):**
   * Extracts cross-boundary keys (`defs` & `links`) during T1/document analysis:
     * **HTTP:** Express, NestJS, Next.js App Router, FastAPI, Flask, Django, Spring (`@GetMapping`, `@PostMapping`, etc.) ↔ `fetch`, `axios`, `requests`, Feign, and OpenAPI/Swagger paths.
     * **Events & Data:** Kafka producers/consumers, AsyncAPI channels, SQL `CREATE/ALTER TABLE`, JPA/SQLAlchemy tables.
     * **Config & IaC (Key Names Only):** `application*`, `bootstrap*`, `values*`, `config.*`, Terraform `env`/`environment` blocks, Kubernetes `env`/`ConfigMap`/`Secret` keys ↔ `@Value`, `process.env`, `os.getenv` (with `PRICING_URL` ↔ `pricing.url` normalization).
     * **Docs:** Explicit relative file links in `.md` and `.mmd` (`[x](../src/a.ts)`, `click Node "../src/a.ts"`).
4. **Redaction Gate & Persistence (`unit.repository.ts`, `redaction.util.ts`):**
   * Original text is parsed in memory (preserving exact line/column anchors), then **all text passes `redactWithCount()`** (11 bounded regex rules: PEM keys, AWS/GitHub/Slack/Google/Stripe/LLM tokens, JWTs, URL passwords, Auth headers, secret-named assignments) before writing to `chunks`.
   * Commits `working` snapshot, runs `gc.sql` (retains last 5 commit snapshots per branch + working snapshot; deletes orphan units/chunks/runs), and records `REDACTION_RULESET_SHA`.
5. **T2 — Opt-In Compiler Analysis (`t2/t2.service.ts`, `indexers.service.ts`, `t2.repository.ts`):**
   * Triggered manually (`RAG: Run Compiler Analysis`). Requires **VS Code Workspace Trust** + **per-source consent**.
   * Copies unredacted source into an isolated staging directory under `globalStorageUri/rag-staging` (never runs in workspace; refuses binaries located inside indexed sources).
   * Runs `scip-typescript`, `scip-python`, or `scip-java`, parses `index.scip` protobuf, matches definitions/references onto existing T1 symbols by `(rel_path, name_line, name_col)`, inserts `links` at `confidence = 4`, binds them to `snapshot_active_runs`, and deletes the staging folder.
6. **T4 — Passive Coverage Import (`impact/coverage.service.ts`):**
   * At query time (`rag_affected_tests`), reads existing local coverage files (`lcov.info`, `coverage.json`, `jacoco.xml`) without executing tests, reporting per-symbol status (`covered`, `uncovered`, `outdated`, `unknown`).

### 3. Search, Impact, MCP & AI Chat Retrieval (`query.repository.ts`, `impact.ts`, `src/mcp/`, `retriever/`)
* **Hybrid Search (`search()`):**
  * **Lexical:** PostgreSQL `tsvector` (`simple` + `english`) on symbol name/qualified name/tokens/chunks + `pg_trgm` similarity + in-schema link centrality (`0.2 * ln(1 + count)`).
  * **Semantic (optional):** When `filesExporter.rag.embeddingModel` is set, embeds query via localhost Ollama `/api/embed`, queries per-model partial HNSW `halfvec` index (`nearestSql`, top 40 per source), and merges lexical + semantic lists via Reciprocal Rank Fusion (`fuse()`). Gracefully degrades to lexical on Ollama failure.
* **Cross-Source Impact (`computeImpact()`):**
  * Executes bounded multi-hop BFS across all `src_*` schemas inside a single `REPEATABLE READ READ ONLY` transaction with `statement_timeout = 5000 ms`, filtering only live T2 runs (`live_runs`), propagating `min(pathConfidence)`, and returning explicit `truncatedBy: 'depth' | 'nodes' | 'time' | null`.
* **MCP Server (`src/mcp/rag-mcp-stdio.ts`):**
  * Official `@modelcontextprotocol/server` v2 stdio server reading a secret-free connection profile JSON, opening a `default_transaction_read_only=on` pool.
  * Exposes 8 read-only tools (`rag_list_sources`, `rag_check_freshness`, `rag_search`, `rag_get_code_snippet`, `rag_blast_radius`, `rag_trace_call_path`, `rag_affected_tests`, `rag_query_arch_rules`) + 1 opt-in write tool (`rag_trigger_sync` when `allowWriteTriggers: true`). Every response carries freshness metadata and wraps repo text in randomized `<rag_untrusted_source nonce="...">` boundaries.
* **AI Chat `+ RAG` Bridge (`suggest.service.ts`, `retriever.service.ts`, `context.service.ts`):**
  * **Step 1 (Deterministic):** `suggestFiles()` runs `search(limit: 8)` + 1-hop `defs`/`links` expansion (up to 12 files).
  * **Step 2 (Optional Local LLM Retriever):** When `filesExporter.rag.retrieverModel` is configured (default target `ollama-local`), `retrieveWithModel()` runs a bounded tool-calling loop (`max 5 turns`, `25s`, `25 files`) with 4 read-only tools (`search`, `read_symbol`, `dependents`, `finish`) and **prepends** its picks ahead of Step 1 (never deleting deterministic hits). `SeenIndex` prevents the LLM from hallucinating arbitrary file paths.

---

## 🤖 Deep Dive: Does It Use Local Ollama LLM for Semantic Info on Files, Classes, Methods?

### Direct Answer
**YES — partially, optionally, and strictly off by default.**
Local Ollama is used in **three distinct places** inside the RAG pipeline, all guarded by `loopbackUrl()` (`http://localhost` / `127.0.0.1` / `::1` only, cloud/remote Ollama hosts explicitly rejected via `/api/show` `remote_host` check, and models loaded by sync are unloaded afterward via `holdModels()` sending `keep_alive: 0`):

| Ollama Role | Setting & Default | Actual Implementation | Granularity Covered | Exposed to Agents / UI? |
| :--- | :--- | :--- | :--- | :--- |
| **1. Semantic Code Summarization** | `filesExporter.rag.summaries` (`false`) + `summaryModel` (`qwen2.5-coder:7b`) | `src/services/rag/summary.service.ts` (`POST /api/generate`, `temp: 0`, `num_predict: 120`, `think: false`) | **2 levels only:** `'parts'` (functions, methods, classes, routes, tables ≥ 200 chars) → `'files'` (bottom-up rollup of part summaries + first 4,000 chars). | **NO.** Written to `chunk_summaries`, prepended to `c.content` solely before embedding. **Never shown in MCP or UI.** |
| **2. Dense Embeddings** | `filesExporter.rag.embeddingModel` (`""`, e.g. `nomic-embed-text`) | `src/services/rag/embedding.service.ts` (`POST /api/embed`, `BATCH = 16`, `truncate: true`) | Every non-empty chunk in `chunks` (both symbol parts and full files). Stored as `halfvec` in `chunk_embeddings` keyed by `model` or `model+summaryModel@1`. | Indirectly via `rag_search` / `+ RAG` RRF hybrid ranking. |
| **3. Agentic File Re-Ranker / Retriever** | `filesExporter.rag.retrieverModel` (`""`, e.g. `qwen3:14b`) | `src/services/rag/retriever/retriever.service.ts` (`POST /api/chat` with tool calls) | File-level selection (`finish({ files: [{ file, reason }] })`) using in-process `search`, `read_symbol`, `dependents`. | **YES** (prepends ranked files with rationale to AI Chat `+ RAG` references). |

### Zero-Concession Findings on the Current Ollama Semantic Layer

1. **No Structured Semantic Ontology (Prose-Only):**
   * The prompt in `summary.service.ts` asks for *"one or two plain sentences what this code does and which feature it belongs to"*.
   * `chunk_summaries` stores only raw `summary TEXT` — **zero structured fields** (`side_effects`, `invariants`, `error_modes`, `architectural_layer`, `domain_tags`).
2. **Flat `'parts'` Pass — No Class-over-Method or Module/Package Hierarchy:**
   * `fragmentsSql()` only distinguishes `s.kind = 'file'` vs `NOT (s.kind = 'file')`.
   * Consequently, a **class** is summarized from its raw body (truncated at 12,000 chars) in the exact same pass as its **methods**, rather than rolling up method summaries into a class summary and file summaries into a **package/module or Leiden community summary**.
3. **Zero Progressive Disclosure Value for Agents:**
   * Because `chunk_summaries.summary` is never returned by `rag_search` or a dedicated `rag_get_semantic_context` tool, agents still have to fetch raw code snippets to understand intent — throwing away the biggest token-saving payoff of paying for local LLM summarization.
4. **Poor Cost/Benefit Ratio Today (Confirmed by Owner Benchmark):**
   * On the owner's `U4` test-project evaluation (`2026-12-30`), enabling Ollama summaries took ~50 minutes and yielded **no statistically significant gain** in MRR or Recall@10 over `nomic-embed-text` embeddings alone (which improved MRR by `+0.057` to `+0.070` in ~75 seconds on 345 files).
5. **Subtle Stale-Parent Bug in `summary.service.ts`:**
   * When a child part fails to summarize (skipped after error), the parent file may still summarize with `'-'` for that part. On a subsequent sync, when the child part finally succeeds, `save()` invalidates the child's embedding (`DELETE FROM chunk_embeddings`) **but never invalidates the parent file's stale `chunk_summaries` row**.
6. **Zero Hardware / Thermal Protection:**
   * `summarizeSource()` loops serially over every missing chunk (`for (const fragment of missing.rows)`) with no CPU load or free-RAM check, risking laptop thermal throttling during large initial runs.

---

## 🧩 Evolutivity Audit: External Tool Integration (`Graphify`, `code-graph-rag` & 2026 RAG Landscape)

### Verdict: Is the Current Architecture Evolutive for External Tool Calls?
**NO — NOT WITHOUT REFACTORING TWO ARCHITECTURAL BOUNDARIES.**

Evidence from the shipped code:
1. **Closed Ingestion Boundary:**
   * `src/services/rag/analyzers/analyzer.service.ts` hardcodes `LANGUAGES` (`ts`, `tsx`, `js`, `java`, `python`) and `DOCUMENT_LANGUAGES`. There is no plugin registry or `IRagExtractorPlugin` interface.
   * `src/interfaces/rag/rag.interface.ts` locks `AnalyzerName` to `'scip-typescript' | 'scip-python' | 'scip-java'`.
   * `src/services/rag/t2/t2.repository.ts` (`bindRun()`) accepts only `ScipDocument[]` and hardcodes `RESOLVED_CONFIDENCE = 4`. It cannot import generic `(source, target, kind, confidence, provenance)` graphs or community clusters from external tools.
   * `tools/graphify/install.sh` and `tools/graphify/graphify-utils.py` exist in the repository as **dead/unwired utility scripts**.
2. **Closed Retrieval / MCP Boundary:**
   * `src/mcp/` is a **server-only** implementation. There is no **MCP Client Broker / Tool Federation** layer capable of invoking external MCP servers (`code-graph-rag`, `codebase-memory-mcp`, `Graphify`, `code-review-graph`) under a unified tool surface, unified token budget, and unified `redaction.util.ts` firewall.
   * **Warning against naive stacking:** Registering `files-exporter-rag` + `codebase-memory-mcp` + `code-graph-rag` + `Graphify` directly in VS Code / Claude Code simultaneously causes **severe MCP schema bloat** (50+ overlapping tools burning ~45k–55k context tokens before turn 1) and **completely bypasses `redaction.util.ts`**.

### Comparative Evaluation Matrix — External Tools & `RAG solution 01` Landscape

| Tool / Solution | License & Enterprise Gate | Core Strength Over Current VFE RAG | Critical Risks / Weaknesses | Recommended Role in VFE Evolution |
| :--- | :--- | :--- | :--- | :--- |
| **Graphify** (`graphifyy`) | Apache-2.0 / MIT *(Open-core: Cloud is commercial)* | ~40 Tree-sitter languages; **Leiden community detection** & god-node architecture maps; promotes `# NOTE:` / `# WHY:` comments & ADRs to first-class nodes; `EXTRACTED` vs `INFERRED` tags; multimodal docs/PDFs/images. | **No vector DB**; slow rebuild (~31 min on 29k files); BFS `graphify query` is token-heavy (~1,500 tok); **HIGH EGRESS RISK** (auto-detects Kimi/Gemini/OpenAI/Claude in doc mode unless forced to `--code-only` or `GRAPHIFY_BACKEND=none`). | **Opt-In Post-Commit Importer (`Confidence = 1–2`)** strictly in `--code-only` / `GRAPHIFY_BACKEND=none` mode to import **Leiden communities**, **god-nodes**, and **`# WHY:` rationale links** into PG 19. |
| **code-graph-rag** (`vitali87/code-graph-rag`, `cgr`) | **MIT** *(Note: audit upstream deps — SkillsLLM flagged 1 warning)* | 15+ full languages (C++, Rust, Go, C#, PHP, Lua, etc.) + `ast-grep` tier (COBOL, Kotlin, Ruby, Bash); embedded SQLite default (`~/.cgr/graph.sqlite`); compiler frontends (`libclang`, `go/types`, `javac`, Roslyn, Jedi); **dynamic runtime tracing (`cgr trace` / eBPF)**; dead-code detection; AST-safe surgical refactoring; `cgr export -o graph.json` & `cgr mcp-server`. | Requires Python 3.12+ & `ripgrep`; weaker cross-service HTTP/Kafka/K8s/Terraform contract graph than VFE T3; no built-in secret redaction gate. | **Opt-In T2.5 Compiler & Dynamic-Trace Adapter**: ingest `cgr export` / `cgr trace` edges into PG 19 (`Confidence = 3–4` for compiler/runtime trace, `1–2` for AST) + optional dead-code & AST-refactoring delegate. |
| **codebase-memory-mcp** (CBM) | **MIT** *(SLSA Level 3 + Sigstore signed)* | **Pure C single static binary (zero runtime deps)**; **165 vendored Tree-sitter grammars**; Hybrid LSP type resolution (12+ langs); bundled int8 `nomic-embed-code` (no Ollama needed); full IaC traversal (`Service -> Image -> Dockerfile -> main`); indexes 28M LOC in ~3 min; 17 MCP tools. | No `pom.xml`/XML maven dependency graph; no built-in secret redaction gate; young project (Feb 2026); F1 on complex TS generics ~53–58%. | **#1 Candidate for Tier-1 Polyglot & IaC External Adapter** (extends VFE beyond 5 languages to Go/Rust/C#/C++/Docker/Helm with zero Python/Node runtime burden). |
| **code-review-graph** (CRG) | **MIT** | **~0.425s incremental SQLite AST update** safe for post-edit / AI Stop hooks; local ONNX embeddings (`fastretrieval`); built-in MCP tool allow-list filter (25 → 8 tools cuts schema overhead 70%). | Narrower cross-language protocol/contract support; no native `post-commit` hook out of the box. | **Architectural Blueprint** for VFE's missing **sub-second file-save micro-sync** and **MCP tool allow-listing**. |
| **CocoIndex / `cocoindex-code`** | **Apache-2.0** | Rust incremental ETL dataflow (`TargetState = Transform(SourceState)`); **semantic AST chunking** (never splits functions mid-body); local SentenceTransformers or Ollama embeddings. | Vector-centric (no deep multi-hop call/impact graph or T3 contracts). | **Pattern Adoption:** Adopt AST-bounded chunking (~1–2k token ceiling) to fix VFE's silent `truncate: true` vector loss. |
| **CodeGraphContext** (CGC) | **MIT** | Property graph + Tree-sitter + optional SCIP; built-in Mermaid export (`cgc diagram`) & cyclomatic complexity / dead-code queries. | Python stack overhead; overlaps heavily with `code-graph-rag` and CBM with smaller language coverage. | **Secondary / Optional** — redundant if CBM or `code-graph-rag` is bridged. |
| **Claude Context** (`@zilliz/claude-context-core`) | **MIT** | Clean TypeScript Merkle-tree incremental sync + AST chunking + BM25/Dense hybrid. | Requires Milvus (heavy Docker infra) or Zilliz Cloud (violates local-first zero-egress). | **Reject as Backend** — VFE's PG 19 + `pgvector` already outperforms it on relational + contract queries with lower ops friction. |
| **Serena** / **GitNexus** | **GPL-3.0** / **PolyForm-NC** | Serena: live LSP symbol editing; GitNexus: browser graph explorer. | **BLOCKING LICENSE VIOLATION:** GPL-3.0 copyleft (Serena) and non-commercial PolyForm-NC (GitNexus) fail enterprise OSS compliance gates. | **HARD REJECT** for bundling or tight integration. |
| **LatticeDB** (Zig) / **HelixDB** (Rust) | **Apache-2.0** | Unified single-binary/single-file Graph + Vector + FTS + Personalized PageRank + Copy-on-Write branching (`db.fork()`), zero server daemon. | Immature ecosystem compared to PostgreSQL 19; no SQL ecosystem (`psql`/JDBC tools). | **Watchlist (V2 Storage Driver):** Strong candidate behind an `IRagStorageDriver` port if Windows support or zero-PG-install becomes mandatory. |
| **General Doc-RAG Frameworks** (`Haystack 3`, `LightRAG`, `RAGFlow`, `LangGraph`, `DSPy`, `MS GraphRAG`) | MIT / Apache-2.0 | `Haystack 3` / `openevals` / `RAGAS`: CI retrieval & faithfulness evaluators; `DSPy`: metric-driven prompt compilation; `RAGFlow`: DeepDoc OCR/tables for scanned PDFs. | `MS GraphRAG` (maintenance mode, ~$430/10M tok, 38k–331k tok/query) and `LightRAG` (~100k tok/query) are prohibitively expensive and wrong for deterministic code graphs. | **Do NOT adopt as core.** Cherry-pick **CI evaluation metrics** (`Recall@K`, `NDCG`, `Faithfulness`, `Citation grounding`) and **DSPy prompt tuning** for local retriever/summarizer. |

---

## 🚨 Prioritized Critical & High Audit Findings (Defect Register)

| ID | Severity | Area | Verified Evidence in Codebase | Impact |
| :---: | :---: | :--- | :--- | :--- |
| **F-01** | **CRITICAL** | Evolutivity / Ingestion | `analyzer.service.ts` hardcodes `LANGUAGES`; `rag.interface.ts` hardcodes `AnalyzerName`; `t2.repository.ts` (`bindRun`) accepts only `ScipDocument[]` with fixed `confidence = 4`. `tools/graphify/*` is unwired. | Cannot plug in `Graphify`, `code-graph-rag`, `codebase-memory-mcp`, or new languages without modifying core RAG internals. |
| **F-02** | **HIGH** | Local LLM Retriever Bug | `src/services/rag/retriever/retriever-tools.service.ts` calls `search(pool, { query, limit: 8 })` **omitting `embedding`**, even though `findSuggestions()` received `options.embedding`. | Local LLM retriever (`qwen3:14b`) is blind to semantic embeddings and falls back to pure lexical search on every agentic turn. |
| **F-03** | **HIGH** | Vector Recall Collapse | `embedding.service.ts`: `embed()` passes 32,000-char chunks with `truncate: true` (silently dropping code tails beyond model context), and `nearestSql()` lacks `SET LOCAL hnsw.iterative_scan = strict_order;` when filtering by `languages`/`kinds`/`module`. | Large classes/files lose semantic coverage past ~2k tokens; filtered semantic queries can return < `limit` or empty results from HNSW top-40 cutoff. |
| **F-04** | **HIGH** | Ollama Enrichment Value & Bug | `summary.service.ts` stores plain prose only, never exposes summaries in MCP/UI, flattens class+method into one pass, has no CPU/RAM throttle, and `save()` never invalidates parent file summary when a retried child part succeeds. | High compute cost (~50 min on U4) for zero statistically proven retrieval gain and zero direct token savings for agents. |
| **F-05** | **HIGH** | Security / Superuser TCP | `tcp-login.util.ts` + `pg-ctl-server.controller.ts` enable `127.0.0.1:54329` `scram-sha-256` authentication using the OS **PostgreSQL superuser** account, with password stored in `.vfe-rag-password` and copied to OS clipboard. | Any local process/clipboard reader gaining that password gets full superuser rights (including `COPY ... PROGRAM` RCE risk in Postgres). |
| **F-06** | **MEDIUM** | T2 Fragility & Scale | `live_runs` invalidates an entire source's T2 SCIP graph on **any single-file edit** (`manifest_sha` mismatch); `scip-java` remains unverified; `search()` queries schemas sequentially in a `for` loop; centrality ignores cross-source callers. | T2 compiler precision vanishes on every edit until a full staging rebuild; multi-source search latency scales linearly with source count. |
| **F-07** | **MEDIUM** | Secret Redaction Gaps | `redaction.util.ts` uses 11 static regexes with no Shannon entropy detector and does **not** inherit user-defined regex anonymization rules from the Export Tab. | Custom internal tokens/secrets not matching standard prefixes pass unredacted into PG 19 and local Ollama prompts. |
| **F-08** | **MEDIUM** | Staleness & Visualization | No debounced file-save watcher or resource-guarded Git `post-commit` hook; no Leiden community / dead-code map; Epic 8 Cytoscape.js graph canvas unbuilt. | Agents operate on stale graphs between manual syncs and lack a macro architectural orientation view for unfamiliar repos. |

---

## 🚀 Target Evolutive Architecture — How It Could Be Better

To keep `vscode-file-exporter`'s unique moat (**Redaction Gate + Cross-Source T3 Contracts + AI Chat Integration + Zero Egress**) while making it genuinely **evolutive**, implement this 4-pillar upgrade roadmap:

### Pillar 1: External Fact Adapter SPI (`IExternalFactAdapter`) — Zero-Coupling Tool Ingestion
Replace the hardcoded SCIP-only `t2.repository.ts` write path with a **tool-agnostic canonical ingestion contract** while keeping PostgreSQL 19 as the **single redacted source of truth**:

```ts
export interface ExternalFactBatch {
  readonly adapterId: string;        // e.g. 'scip-typescript' | 'graphify' | 'code-graph-rag' | 'codebase-memory-mcp'
  readonly adapterVersion: string;
  readonly scope: 'file' | 'module' | 'source';
  readonly defaultConfidence: 1 | 2 | 3 | 4; // 4=Compiler/RuntimeTrace, 3=HybridLSP, 2=ExtractedAST, 1=Inferred
  readonly defs: ReadonlyArray<{ readonly relPath: string; readonly nameLine: number; readonly nameCol: number; readonly key: string }>;
  readonly links: ReadonlyArray<{ readonly relPath: string; readonly line: number; readonly callerKey?: string; readonly targetKey: string; readonly kind: string; readonly confidence?: number }>;
  readonly communities?: ReadonlyArray<{ readonly communityId: number; readonly label: string; readonly memberPaths: readonly string[]; readonly hubSymbols: readonly string[] }>;
  readonly rationales?: ReadonlyArray<{ readonly relPath: string; readonly line: number; readonly tag: 'NOTE' | 'WHY' | 'ADR'; readonly text: string }>;
}

export interface IExternalFactAdapter {
  readonly id: string;
  readonly supportedLanguages: readonly string[];
  readonly requiresWorkspaceTrust: boolean;
  readonly requiresStagingCopy: boolean;
  probe(): Promise<{ readonly available: boolean; readonly version?: string; readonly warning?: string }>;
  extract(context: ExternalAdapterContext): Promise<ExternalFactBatch>;
}
```

* **Mandatory Adapter Guardrails:**
  * Every external adapter **MUST** pass all emitted text/keys/rationales through `redaction.util.ts` before DB insertion.
  * `GraphifyAdapter` **MUST** invoke `graphify update . --code-only` with `GRAPHIFY_BACKEND=none` (and `GRAPHIFY_QUERY_LOG_DISABLE=1`) to guarantee **zero cloud egress**.
  * `CodeGraphRagAdapter` ingests `cgr export -o graph.json` (and optional `cgr trace` runtime-observed calls at `confidence = 4`, tagged `RUNTIME_OBSERVED`).
  * `CodebaseMemoryAdapter` queries/imports polyglot & Dockerfile/K8s/Helm edges for languages beyond VFE's 5 core grammars.
  * Merge precedence remains strictly deterministic: **Contract (`5`) > Compiler / Runtime Trace (`4`) > Hybrid LSP (`3`) > T1 AST (`2`) > External Heuristic (`1`) > LLM (`0`)**.

### Pillar 2: Unified MCP Broker & Retrieval Fixes (Quick Wins, Massive Impact)
1. **Fix `retriever-tools.service.ts` (1-day fix):** Pass `embedding?: EmbeddingEndpoint` into `runTool()` so the local LLM retriever uses hybrid vector+lexical search, and expose `trace_path` + `affected_tests` inside its toolbelt.
2. **Fix Vector Chunking & Filtered HNSW (`embedding.service.ts`):**
   * Split chunks to **AST-bounded ~1,500-token windows** (preserving symbol signature + file header prefix) instead of `truncate: true` on 32k-char blobs.
   * Execute `SET LOCAL hnsw.iterative_scan = strict_order;` inside `nearestSql()` so `languages`/`kinds`/`module` filters never suffer recall collapse.
   * Parallelize per-source lexical & semantic queries via `Promise.all()`.
3. **Add Optional Local Cross-Encoder Reranker:** Add a lightweight local reranker step (e.g., local Ollama/ONNX `bge-reranker-v2-m3`) on the top 40 RRF candidates before returning top 10. Typically delivers **+10–20% MRR** at ~150 ms query latency with **zero** 50-minute indexing penalty.
4. **Governed MCP Federation (Single-Facade Principle):** Never ask agents to load 4 redundant MCP servers. Expose **one** `files-exporter-rag` MCP server (adding `rag_get_architecture_map` for Leiden communities/god-nodes/dead-code and `rag_get_semantic_context` for structured summaries), routing to external adapters behind the redaction firewall.

### Pillar 3: Upgrade Local Ollama Semantic Enrichment (Structured, 3-Tier, Exposed & Guarded)
If you keep local Ollama enrichment, make it pay for itself:
1. **True 3-Tier Bottom-Up Rollup:**
   * **Tier 1 (Leaf):** Functions / Methods / Routes / Config blocks.
   * **Tier 2 (Container):** Classes (from Tier-1 method summaries) → Files (from Tier-2a/Tier-1 summaries + imports).
   * **Tier 3 (Architecture):** Modules / Leiden Communities (from Tier-2 file summaries + cross-module edges).
2. **Structured JSON Output (`format: schema`):** Add `structured_context JSONB` to `chunk_summaries` capturing `{ intent, side_effects[], invariants[], error_modes[], domain_tags[] }` via Ollama JSON Schema mode.
3. **Expose Summaries to Agents & UI:** Return compact semantic cards in `rag_search` and `rag_get_semantic_context` so coding agents orient in ~150 tokens instead of reading 3,000-token raw snippets.
4. **OS Resource Guard + Parent Invalidation:** Pause summarization when free RAM < 2 GB or 1-min CPU load > 50% of cores; invalidate parent file summary whenever a retried child summary succeeds; add controlled concurrency (`2` workers on high-VRAM machines, `1` default).

### Pillar 4: Security, Freshness & Visual Graph Hardening
1. **Replace Superuser TCP Login:** Provision a dedicated least-privilege PostgreSQL role (`vfe_reader` with `GRANT USAGE, SELECT` only on `rag_catalog` and `src_*`) for `127.0.0.1:54329` DB-tool logins.
2. **Unify Redaction + Entropy Scoring:** Add bounded Shannon entropy detection for high-entropy literals (`>= 4.5` bits/char, len >= 20) and bridge Export Tab custom anonymization regexes into `redaction.util.ts` (bumping `REDACTION_RULESET_SHA`).
3. **Sub-Second Incremental Freshness:** Add a debounced (`500 ms`) workspace file-save micro-sync (T0/T1/T3 only, skipping Ollama/T2) + optional resource-guarded Git `post-commit` hook for background embedding/external-graph refresh.
4. **Module-Scoped T2 Validity:** Key `snapshot_active_runs` by `(snapshot_id, module, analyzer)` + per-unit `content_sha` so editing 1 file in module A does not wipe out T2 SCIP links in modules B–Z.
5. **Interactive Graph RAG Canvas (Epic 8):** Project `rag_blast_radius` + Leiden communities (`max 250 nodes`) into an offline bundled **Cytoscape.js** panel in the RAG Tab, reusing the concern-colored legend and AI Chat subgraph attachment bridge.

---

## 🗺️ BPMN 2.0-Compatible Mermaid Flowchart — RAG Process (Colored by Concern)

> **Reading Guide:** Solid lines (`-->`) represent **BPMN 2.0 Sequence Flows** inside or across lanes; dashed lines (`-.->`) represent **BPMN 2.0 Message Flows** or **Target Evolutive External Adapter Hooks** (teal dashed nodes). Gateways use standard BPMN 2.0 semantics: `◇ XOR` (Exclusive), `✚ AND` (Parallel), `◯ OR` (Inclusive).

```mermaid
flowchart TB
    %% =========================================================================
    %% POOL 1: CLIENTS & TRIGGERS (PRESENTATION / AGENTS)
    %% =========================================================================
    subgraph PoolClients["🏊 Pool 1: Developer & AI Agent Clients (Presentation & Triggers)"]
        direction LR
        StartSync(("▶ Start<br/>RAG Sync /<br/>Compiler Analysis"))
        StartQuery(("▶ Start<br/>Query / +RAG /<br/>MCP Tool Call"))
        RagTabUI("🖥️ [User Task]<br/>RAG Tab UI<br/>Dashboard · Console · Controls")
        AiChatUI("💬 [User Task]<br/>AI Chat Tab<br/>+RAG References Bridge")
        ExtAgent("🤖 [External Participant]<br/>AI Coding Agents<br/>Copilot · Claude · Cursor · Gemini")
        GraphCanvasUI("🕸️ [Future Epic 8]<br/>Cytoscape.js Graph Canvas<br/>≤250 Nodes · Leiden Clusters")
    end

    %% =========================================================================
    %% POOL 2: VS CODE EXTENSION HOST (CONTROL PLANE)
    %% =========================================================================
    subgraph PoolHost["🏊 Pool 2: VS Code Extension Host (Thin Control Plane)"]
        direction LR
        RagHandler("🧭 [Service Task]<br/>rag.handler.ts &<br/>rag-panel.handler.ts")
        PgLifecycle("🛠️ [Service Task]<br/>PgCtlServerController<br/>initdb · start · stop · restart")
        ApprovalGate{"◇ XOR:<br/>External Source<br/>Approved?"}
        TrustGate{"◇ XOR:<br/>Workspace Trusted<br/>& Per-Source Consent?"}
        SpawnWorker("🚀 [Send Task]<br/>Spawn Detached Worker<br/>rag-worker.ts (PID Tracked)")
    end

    %% =========================================================================
    %% POOL 3: DETACHED INDEXING WORKER & EXTERNAL ADAPTERS (T0-T4)
    %% =========================================================================
    subgraph PoolWorker["🏊 Pool 3: Detached Sync Worker — Deterministic Analysis (T0–T4) & Evolutive External Adapters"]
        direction TB
        T0Inv("📂 [Service Task] T0 Inventory<br/>listSourceFiles · .gitignore/.ragignore<br/>Block .env & *.min.js · Module Detection")
        DiffGate{"◇ XOR:<br/>mtime/size/fingerprint<br/>Changed?"}
        ReuseUnit("♻️ [Service Task]<br/>Reuse Existing unit_id<br/>0 Re-Parse / 0 Re-Embed")

        ParallelAnalyze{"✚ AND:<br/>Dispatch Extractors"}

        T1AST("🌳 [Service Task] T1 Syntax AST<br/>web-tree-sitter WASM<br/>TS · TSX · JS · Java · Python")
        T3Contracts("🔗 [Service Task] T3 Contracts & Docs<br/>HTTP · OpenAPI · AsyncAPI · Kafka<br/>SQL/ORM · K8s/TF Keys · .md/.mmd Links")
        T2Staging("📦 [Sub-Process] T2 Compiler SCIP<br/>Private Staging Copy · Refuse Repo Binaries<br/>scip-typescript · scip-python · scip-java")

        ExtSpiPort{"◯ OR [TARGET EVOLUTIVE SPI]:<br/>IExternalFactAdapter<br/>Opt-In External Tools"}
        ExtGraphify("🕸️ [External Adapter - Target]<br/>Graphify (--code-only, BACKEND=none)<br/>Leiden Communities · God-Nodes · #WHY")
        ExtCGR("🧬 [External Adapter - Target]<br/>code-graph-rag (cgr export / trace)<br/>15+ Langs · Dynamic eBPF/Test Trace · Dead Code")
        ExtCBM("⚡ [External Adapter - Target]<br/>codebase-memory-mcp (Pure C)<br/>165 Grammars · Hybrid LSP · Docker/Helm IaC")

        JoinAnalyze{"✚ AND:<br/>Merge by Confidence<br/>5>4>3>2>1>0"}
        RedactionGate("🛡️ [Security Task] MANDATORY Redaction Gate<br/>redaction.util.ts (Bounded Regex + Target Entropy)<br/>Strip Secrets · Config Key Names Only")
        PersistSnap("💾 [Service Task] Transactional Upsert<br/>writeUnit · publishSnapshot · gc.sql<br/>Update REDACTION_RULESET_SHA")
    end

    %% =========================================================================
    %% POOL 4: LOCAL OLLAMA SEMANTIC & VECTOR LAYER
    %% =========================================================================
    subgraph PoolOllama["🏊 Pool 4: Local Ollama AI Layer (Strictly http://localhost — Zero Cloud Egress)"]
        direction TB
        LoopbackGuard{"◇ XOR:<br/>Loopback URL &<br/>Not Cloud Model?"}
        ModelLease("🔒 [Service Task] holdModels()<br/>Check /api/ps · Track Owned Models")
        SumGate{"◇ XOR:<br/>Summaries Enabled?<br/>(Default: OFF)"}
        ResourceGuard("🌡️ [Target Guard]<br/>Check Free RAM ≥ 2GB<br/>& CPU ≤ 50%")
        OllamaSum("🧠 [Service Task] Bottom-Up Summarizer<br/>summary.service.ts (qwen2.5-coder:7b)<br/>As-Built: parts→files Prose<br/>Target: 3-Tier Structured JSON Cards")
        OllamaEmbed("📐 [Service Task] Chunk Embedder<br/>embedding.service.ts (nomic-embed-text)<br/>POST /api/embed (BATCH=16) · halfvec<br/>Target: AST Sub-Chunking (No Silent Truncate)")
        UnloadModels("🧹 [Service Task] Model-Scoped Unload<br/>POST /api/generate keep_alive: 0<br/>(Owned Models Only)")
    end

    %% =========================================================================
    %% POOL 5: POSTGRESQL 19 + PGVECTOR STORAGE
    %% =========================================================================
    subgraph PoolPG["🏊 Pool 5: Dedicated Local PostgreSQL 19 + pgvector (Unix Socket peer + 127.0.0.1:54329)"]
        direction LR
        PgCatalog[("🗄️ rag_catalog<br/>sources · modules<br/>link_kinds · metadata")]
        PgGraph[("🗄️ src_* Schemas (Graph & Lex)<br/>units · symbols · defs · links<br/>snapshots · live_runs · GIN tsvector")]
        PgVectors[("🗄️ src_* Schemas (Semantics)<br/>chunks (Redacted) · chunk_summaries<br/>chunk_embeddings (Partial HNSW halfvec)")]
        T4Coverage[/"📊 [Data Object] T4 Coverage<br/>lcov.info · coverage.json · jacoco.xml<br/>(Read-Only On Disk)"/]
    end

    %% =========================================================================
    %% POOL 6: RETRIEVAL, IMPACT & MCP QUARANTINE
    %% =========================================================================
    subgraph PoolQuery["🏊 Pool 6: Read-Only Retrieval, Impact Engine & Unified MCP Server"]
        direction TB
        QueryRouter{"◇ XOR:<br/>Query Intent?"}
        HybridSearch("🔎 [Service Task] Hybrid Search<br/>Lexical tsvector + pg_trgm + Centrality<br/>+ HNSW Vector + RRF Fusion<br/>Target: iterative_scan + Local Reranker")
        ImpactEngine("💥 [Service Task] Impact & Arch Rules<br/>REPEATABLE READ BFS (maxDepth/Nodes/5s)<br/>rag_blast_radius · trace_path · affected_tests · rules")
        LocalRetriever("🤖 [Sub-Process] Local LLM Retriever<br/>retriever.service.ts (≤5 Turns, 25s, SeenIndex)<br/>⚠️ BUG: search() Drops embedding Today")
        McpServer("🔌 [Service Task] Unified MCP SDK v2 (stdio)<br/>9 Tools · Read-Only Pool Default<br/>Freshness Envelope · Target: External Tool Broker")
        NonceFence("🚧 [Security Task] Output Quarantine<br/>Strip Zero-Width Unicode<br/>Wrap in &lt;rag_untrusted_source nonce&gt;")
        EndDelivered((("⏹ End<br/>Redacted &amp; Fresh<br/>Context Delivered")))
    end

    %% =========================================================================
    %% LEGEND (BY ARCHITECTURAL CONCERN & BPMN 2.0)
    %% =========================================================================
    subgraph Legend["🎨 Legend — Architectural Concern Colors & BPMN 2.0 Notation"]
        direction LR
        LC1("Clients & UI")
        LC2("Host Control Plane")
        LC3("Deterministic T0–T4")
        LC4("Security & Gateways")
        LC5("Local Ollama AI")
        LC6[("PG 19 Storage")]
        LC7("Evolutive External Tools")
    end

    %% =========================================================================
    %% SEQUENCE & MESSAGE FLOWS
    %% =========================================================================
    StartSync --> RagTabUI
    RagTabUI -.->|"IPC Message"| RagHandler
    RagHandler --> PgLifecycle
    RagHandler --> ApprovalGate
    ApprovalGate -->|"Approved"| SpawnWorker
    ApprovalGate -->|"Rejected"| EndDelivered

    SpawnWorker -.->|"Child Process IPC"| T0Inv
    T0Inv --> DiffGate
    DiffGate -->|"Unchanged"| ReuseUnit
    DiffGate -->|"Changed / New"| ParallelAnalyze

    ParallelAnalyze --> T1AST
    ParallelAnalyze --> T3Contracts
    ParallelAnalyze --> TrustGate
    TrustGate -->|"Trusted + Consented"| T2Staging
    TrustGate -->|"Untrusted / No Consent"| JoinAnalyze

    ParallelAnalyze -.->|"Target Hook"| ExtSpiPort
    ExtSpiPort -.-> ExtGraphify
    ExtSpiPort -.-> ExtCGR
    ExtSpiPort -.-> ExtCBM

    T1AST --> JoinAnalyze
    T3Contracts --> JoinAnalyze
    T2Staging --> JoinAnalyze
    ExtGraphify -.->|"Confidence 1–2"| JoinAnalyze
    ExtCGR -.->|"Confidence 1–4"| JoinAnalyze
    ExtCBM -.->|"Confidence 1–3"| JoinAnalyze

    JoinAnalyze --> RedactionGate
    ReuseUnit --> PersistSnap
    RedactionGate --> PersistSnap

    PersistSnap --> PgCatalog
    PersistSnap --> PgGraph
    PersistSnap --> PgVectors

    PersistSnap --> LoopbackGuard
    LoopbackGuard -->|"Valid Localhost"| ModelLease
    LoopbackGuard -->|"Off / Remote Refused"| EndDelivered
    ModelLease --> SumGate
    SumGate -->|"ON"| ResourceGuard
    ResourceGuard --> OllamaSum
    OllamaSum --> PgVectors
    OllamaSum --> OllamaEmbed
    SumGate -->|"OFF"| OllamaEmbed
    OllamaEmbed --> PgVectors
    OllamaEmbed --> UnloadModels
    UnloadModels --> EndDelivered

    StartQuery --> AiChatUI
    StartQuery --> ExtAgent
    StartQuery --> RagTabUI
    ExtAgent -.->|"stdio JSON-RPC"| McpServer
    AiChatUI -.->|"IPC +RAG"| RagHandler
    RagTabUI -.->|"Console Query"| RagHandler
    RagHandler --> QueryRouter
    McpServer --> QueryRouter

    QueryRouter -->|"Search"| HybridSearch
    QueryRouter -->|"Impact / Tests / Rules"| ImpactEngine
    QueryRouter -->|"AI Chat +RAG"| LocalRetriever

    HybridSearch <--> PgGraph
    HybridSearch <--> PgVectors
    ImpactEngine <--> PgGraph
    ImpactEngine <--> PgCatalog
    T4Coverage -.->|"Read On-Demand"| ImpactEngine
    LocalRetriever --> HybridSearch
    LocalRetriever --> ImpactEngine
    LocalRetriever -.->|"localhost /api/chat"| LoopbackGuard

    HybridSearch --> NonceFence
    ImpactEngine --> NonceFence
    LocalRetriever --> NonceFence
    ImpactEngine -.->|"Cytoscape JSON"| GraphCanvasUI
    NonceFence -.->|"Redacted Payload"| AiChatUI
    NonceFence -.->|"MCP JSON + Freshness"| ExtAgent
    NonceFence --> EndDelivered

    %% =========================================================================
    %% CONCERN COLOR CLASSES
    %% =========================================================================
    classDef clientConcern fill:#DBEAFE,stroke:#1D4ED8,stroke-width:2px,color:#1E3A8A
    classDef hostConcern fill:#E0E7FF,stroke:#4338CA,stroke-width:2px,color:#312E81
    classDef parseConcern fill:#F3E8FF,stroke:#7E22CE,stroke-width:2px,color:#3B0764
    classDef secConcern fill:#FEE2E2,stroke:#DC2626,stroke-width:2px,color:#7F1D1D
    classDef aiConcern fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef pgConcern fill:#DCFCE7,stroke:#15803D,stroke-width:2px,color:#14532D
    classDef extConcern fill:#CCFBF1,stroke:#0F766E,stroke-width:2px,stroke-dasharray:5 5,color:#134E4A
    classDef eventNode fill:#F8FAFC,stroke:#0F172A,stroke-width:2.5px,color:#0F172A

    class RagTabUI,AiChatUI,ExtAgent,LC1 clientConcern
    class RagHandler,PgLifecycle,SpawnWorker,McpServer,QueryRouter,LC2 hostConcern
    class T0Inv,DiffGate,ReuseUnit,ParallelAnalyze,T1AST,T3Contracts,T2Staging,JoinAnalyze,PersistSnap,HybridSearch,ImpactEngine,T4Coverage,LC3 parseConcern
    class ApprovalGate,TrustGate,RedactionGate,LoopbackGuard,NonceFence,LC4 secConcern
    class ModelLease,SumGate,ResourceGuard,OllamaSum,OllamaEmbed,UnloadModels,LocalRetriever,LC5 aiConcern
    class PgCatalog,PgGraph,PgVectors,LC6 pgConcern
    class ExtSpiPort,ExtGraphify,ExtCGR,ExtCBM,GraphCanvasUI,LC7 extConcern
    class StartSync,StartQuery,EndDelivered eventNode

    style PoolClients fill:#EFF6FF,stroke:#3B82F6,stroke-width:1.5px
    style PoolHost fill:#EEF2FF,stroke:#6366F1,stroke-width:1.5px
    style PoolWorker fill:#FAF5FF,stroke:#9333EA,stroke-width:1.5px
    style PoolOllama fill:#FFFBEB,stroke:#F59E0B,stroke-width:1.5px
    style PoolPG fill:#F0FDF4,stroke:#22C55E,stroke-width:1.5px
    style PoolQuery fill:#F8FAFC,stroke:#475569,stroke-width:1.5px
    style Legend fill:#F8FAFC,stroke:#64748B,stroke-dasharray:3 3
```

### 🎨 Concern Color & BPMN 2.0 Mapping Legend

| Color / Style | Architectural Concern | BPMN 2.0 Elements Used | Boundary & Invariant |
| :--- | :--- | :--- | :--- |
| 🟦 `#DBEAFE` / `#1D4ED8` | **Clients, UI & External Agents** | User Tasks, External Participants | Zero direct SQL, zero Node.js FS access, zero unredacted disk reads for `rag-mcp` refs. |
| 🟪 `#E0E7FF` / `#4338CA` | **Host Control Plane & MCP Routing** | Service Tasks, Send Tasks, XOR Gateways | Thin VS Code IPC adapters + stdio MCP facade; never runs AST parsing on the Host thread. |
| 💜 `#F3E8FF` / `#7E22CE` | **Deterministic Ingestion, Parsing & Traversal (T0–T4)** | Sub-Processes, AND Gateways, Data Objects | Pure TypeScript core (zero `vscode` imports); deterministic graph facts & `REPEATABLE READ` BFS. |
| 🟥 `#FEE2E2` / `#DC2626` | **Security, Trust, Consent & Redaction Gates** | Security Tasks, XOR Gateways | Non-negotiable choke points: Workspace Trust, Staging Copy, `redaction.util.ts`, Loopback Guard, Nonce Quarantine. |
| 🟧 `#FEF3C7` / `#D97706` | **Local Ollama AI & Vector Semantics** | Service Tasks, Sub-Processes | Strictly `http://localhost` only; refuses cloud models; unloads owned models on exit (`keep_alive: 0`). |
| 🟢 `#DCFCE7` / `#15803D` | **PostgreSQL 19 + pgvector Storage** | Data Stores (Cylinders) | Single redacted source of truth; one DB per workspace, one schema per source (`src_*`), rebuildable cache. |
| 🩵 `#CCFBF1` / `#0F766E` *(dashed)* | **Evolutive External Tool Plug-in Surface (Target)** | OR Gateway, External Adapters | Opt-in `IExternalFactAdapter` hooks (`Graphify`, `code-graph-rag`, `codebase-memory-mcp`) + Epic 8 Cytoscape UI, all forced through the Redaction Gate. |

---

## 📋 Actionable Remediation Backlog (Ordered by ROI & Risk Reduction)

| Priority | Action Item | Exact Target Files | Effort | Expected Impact |
| :---: | :--- | :--- | :---: | :--- |
| **P0** | **Fix Local Retriever Embedding Drop Bug** — pass `embedding` into `runTool('search')` and add `trace_path` tool. | `src/services/rag/retriever/retriever.service.ts`, `retriever-tools.service.ts` | 0.5 day | Immediate semantic retrieval boost for AI Chat `+ RAG` with local LLMs. |
| **P0** | **Harden TCP Login Role** — replace PostgreSQL superuser on `127.0.0.1:54329` with a dedicated `vfe_reader` read-only role. | `src/services/rag/server/tcp-login.util.ts`, `pg-ctl-server.controller.ts` | 0.5 day | Eliminates local superuser RCE/tampering blast radius. |
| **P1** | **Fix Vector Truncation & HNSW Filtering** — implement AST-aware ~1,500-token sub-chunking + `SET LOCAL hnsw.iterative_scan = strict_order;` + `Promise.all` cross-source search. | `src/services/rag/embedding.service.ts`, `query.repository.ts`, `unit.repository.ts` | 2 days | Fixes silent recall loss on large classes/files and filtered semantic queries. |
| **P1** | **Introduce `IExternalFactAdapter` SPI & Generic `bindExternalRun()`** — decouple `t2.repository.ts` from `ScipDocument[]` and support confidence `1..4` + Leiden communities + rationale nodes. | `src/interfaces/rag/rag.interface.ts`, `src/services/rag/t2/t2.repository.ts`, `src/services/rag/adapters/` | 3 days | Unlocks zero-coupling plug-in of `Graphify`, `code-graph-rag`, and `codebase-memory-mcp` behind the Redaction Gate. |
| **P1** | **Ship First 2 External Adapters (`codebase-memory-mcp` + `Graphify` `--code-only` / `code-graph-rag`)** + delete/migrate orphaned `tools/graphify/*`. | `src/services/rag/adapters/cbm.adapter.ts`, `graphify.adapter.ts`, `cgr.adapter.ts` | 3–4 days | Extends polyglot coverage from 5 to 165+ languages, adds Leiden architecture maps, `# WHY:` rationale nodes, and optional `cgr trace` runtime edges. |
| **P2** | **Upgrade Ollama Summaries to 3-Tier Structured JSON Cards & Expose in MCP** — fix stale parent invalidation, add CPU/RAM guard, expose via `rag_get_semantic_context`, and evaluate a local cross-encoder reranker via `eval-retrieval.ts`. | `src/services/rag/summary.service.ts`, `schema/source.sql`, `src/mcp/rag-tools.service.ts` | 3 days | Turns Ollama summarization from an invisible cost center into a token-saving progressive disclosure layer for agents. |
| **P2** | **Unify Redaction + Entropy + Debounced Micro-Sync** — add Shannon entropy detection, inherit Export Tab anonymization rules, and add 500 ms debounced T0/T1/T3 save sync. | `src/services/rag/redaction.util.ts`, `src/handlers/rag.handler.ts` | 2 days | Closes non-standard secret leakage and eliminates silent index drift between manual syncs. |
| **P3** | **Deliver Epic 8 Interactive Cytoscape.js Graph Canvas** — project `rag_blast_radius` + Leiden communities (≤ 250 nodes) with AI Chat subgraph lasso attachment. | `src/webview/components/rag-tab/`, `src/handlers/rag-panel.handler.ts` | 4 days | Visual architecture & impact exploration matching Graphify / BMAD Blast Radius Canvas UX natively inside VS Code. |
