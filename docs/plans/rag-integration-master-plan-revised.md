# RAG Integration Plan: Audit and Revised Architecture

- **Document ID:** `BMAD-RAG-PG-003`
- **Audits:** [rag-integration-master-plan.md](./rag-integration-master-plan.md) (`BMAD-RAG-PG-002`, left unchanged)
- **Date:** 2026-12-29
- **Method:** BMAD architecture review (validate, then update). The plan's Section 4 DDL was executed in PGlite 0.6.4, claims were checked against the repository, and analyzers were run on a small Java/TS/TSX/JS/Python fixture.
- **Status:** Proposed. Decisions marked `[ASSUMPTION]` need owner confirmation.

**Evidence tags**

| Tag | Meaning |
| :--- | :--- |
| `[TESTED]` | Reproduced by executing it |
| `[CODE]` | Read in this repository |
| `[DOC]` | Package registry, GitHub release or official specification |
| `[REVIEW]` | Design reasoning, not executed |
| `[VERIFY]` | Believed true, not checked in this audit |

---

## 1. Verdict

**Not ready for Epic 1.** Keep the direction: a canonical relational graph, pluggable extractors, MCP exposure, no Neo4j. Change the foundations first, because several are wrong rather than incomplete.

### 1.1 Blockers

| # | Finding | Evidence | Fix |
| :-- | :--- | :--- | :--- |
| B1 | **Blast radius misses cross-service impact.** From a config key it returns only the key and the Java producer, not the Python consumer or its test. From the producer it returns only itself. From a Java handler it never reaches the TypeScript client, and no plan edge type links a handler to an endpoint. The Kafka case is the plan's own Story 2.4 acceptance test. | `[TESTED]` | AD-6 |
| B2 | **PGlite does not lock its data directory.** A second process opened it and wrote. After both closed, that write was gone, with no error. The plan assumes a lock. | `[TESTED]` | AD-2 |
| B3 | **PGlite blocks the event loop.** During a 4.8 s query, a 10 ms timer fired 0 times out of about 476. In the Extension Host this freezes every extension. | `[TESTED]` | AD-2 |
| B4 | **The blast-radius CTE grows exponentially.** 108 nodes and 1,620 edges: 14 ms at depth 3, 233 ms at depth 4, 4.8 s at depth 5. MCP allows depth 8. Node-level deduplication took 3 ms at depth 5. | `[TESTED]` | AD-6 |
| B5 | **Java overloads crash ingestion.** Two methods with the same qualified name violate the `rag_nodes` unique key. | `[TESTED]` | AD-4 |
| B6 | **Arbitrary SQL from the repository.** `sql_check` comes from `.rag/arch-rules.yaml`. Nothing enforces "read-only", and on a shared database this crosses tenants. | `[REVIEW]` | AD-10 |
| B7 | **The anonymization gate can be bypassed twice.** `rag_get_code_snippet` returns verbatim source, and external indexers such as `codebase-memory-mcp` read the repository path directly from disk. | `[REVIEW]`; path input `[TESTED]` | AD-9 |
| B8 | **No content store.** Node bodies and chunks are never persisted (`rawTextForEmbedding` has no column, `doc_chunk` has no table). The enrichment worker and snippet tool have no defined, redacted source. | `[REVIEW]` | AD-9 |

### 1.2 Major findings

| # | Finding | Evidence |
| :-- | :--- | :--- |
| M1 | `rag_arch_rules.rule_id` is a global primary key. A second repository cannot load the same starter rule. | `[TESTED]` |
| M2 | An edge tagged repository `r1` can point from a node of repository `r2`. Nothing enforces scope. | `[TESTED]` |
| M3 | The HNSW index is used only when the query casts to `halfvec(N)` **and** filters `dimensions = N`. Indexes are per dimension, not per model as the text claims, so two 768-dimension models share one graph. Other dimensions have no index. | `[TESTED]` |
| M4 | Summaries and vectors are keyed by `node_id`, which depends on branch and path. A rename changes `file_id` and often `qualified_name`, which contradicts "rename with zero LLM churn". Every branch duplicates everything. | `[REVIEW]` |
| M5 | "Enterprise PG with RLS": the DDL has no policy, and only `rag_repositories` has `tenant_id`. | `[CODE]` of the DDL |
| M6 | Developers sharing one database write the same `(repo_id, branch)` watermark and overwrite each other, including dirty-tree overlays. | `[REVIEW]` |
| M7 | Only 2 of the 9 MCP tools accept `repo_id`. | `[REVIEW]` |
| M8 | Changing workspace settings can point the database at another host. The extension declares no Workspace Trust capability. | `[CODE]` + `[REVIEW]` |
| M9 | "Zero cloud egress" is misleading: MCP results go to whatever model the agent uses, often a cloud one. | `[REVIEW]` |
| M10 | The first end-to-end sync arrives in Story 3.2 and the first agent-visible value in Epic 4. There is no walking skeleton. | `[REVIEW]` |

### 1.3 The plan versus the repository

| Plan assumes | Reality | Evidence |
| :--- | :--- | :--- |
| `npm run lint` exists | No `lint` script and no `eslint` dependency in [package.json](../../package.json) | `[CODE]` |
| `.eslintrc.json` `overrides` | The repo uses flat config, [eslint.config.mjs](../../eslint.config.mjs). The Section 3.4 JSON does not apply. | `[CODE]` |
| `*.spec.ts` suites run | `npm test` runs seven Python suites, some of which drive TypeScript checks. No runner for `*.spec.ts` is configured. | `[CODE]` |
| Export Tab anonymizer is reusable in TypeScript | The engine is Python, in [files-exporter.py](../../scripts/files-exporter.py), and applies user-supplied rules only. A TS copy would diverge on regex syntax, and "AWS keys and JWTs are redacted" needs built-in detectors that must be written. | `[CODE]` |
| `OllamaProvider.disconnect()` unloads the RAG model | It unloads **every** running Ollama model ([ollama.provider.ts](../../src/services/ai-chat/providers/local/ollama.provider.ts)), including ones used by AI Chat or other tools. | `[CODE]` |
| New runtime dependencies ship | [.vscodeignore](../../.vscodeignore) excludes `node_modules` except `playwright-core`. PGlite assets would be missing. PGlite `dist` is 27 MB; the current VSIX is 6.4 MB. | `[CODE]` |
| Webpack handles workers, MCP entry, WASM | [webpack.config.js](../../webpack.config.js) has one entry and no asset copying | `[CODE]` |
| `engines.vscode ^1.80.0` is enough | VS Code 1.80 ships Node 16 `[VERIFY]`. MCP SDK v2 needs Node 20 or later; `scip-typescript` needs 22.23.4 or later. | `[DOC]` |
| Kickoff prompt path `_specs/rag-integration/MASTER-PLAN.md` | The plan is in `docs/plans/` | `[CODE]` |

Also inconsistent inside the plan: the diagram has 6 layers while the matrix has 8, and `rag-node.repository.ts` (Section 3.3) is absent from the file map.

### 1.4 What to keep

- Relational nodes and edges with recursive CTEs as the portable core, with no dependency on Apache AGE.
- Provenance on every fact (`extractor_id`, `extractor_version`, `confidence`).
- An extractor plugin interface, and a core with no `vscode` imports.
- Git ancestry check with hash-based fallback.
- Token-budgeted, read-only-by-default MCP tools.
- Deterministic graph traversal kept separate from semantic search.
- The DDL applies cleanly and idempotently on PGlite `[TESTED]`.

---

## 2. Code coverage: Java, TypeScript, TSX, JavaScript, Python

The plan has one `AstCodeExtractor` described as "codebase-memory-mcp / Tree-sitter". That is not a coverage strategy. No single technique is enough.

### 2.1 Measured call-edge recall

Fixture: 12 hand-labelled edges covering Java overloads and interface dispatch, a TS path alias and aliased barrel re-export, a JSX component, CommonJS `require`, and Python instance-attribute calls.

| Tool | Java (4) | TS/TSX (3) | JS (1) | Python (4) | Total | Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| Tree-sitter, name matching only | 1 | 0 | 1 | 4 | **6/12** | Deliberately naive: no import resolution |
| SCIP indexers + Tree-sitter scopes | 4 | 3 | 0 | 4 | **11/12** | Misses CommonJS |
| Union of the two rows above | 4 | 3 | 1 | 4 | **12/12** | |
| `graphify` (with inferred edges) | 4 | 3 | 1 | 4 | **12/12** | 8/12 from `EXTRACTED` edges alone |
| `codebase-memory-mcp` 0.13.0 | 3 | 2 | 1 | 4 | **10/12** | Hand-counted. Merges overloads, one wrong edge, only tool that linked the `fetch` call to a route |

**Read this carefully.** The fixture is tiny, I wrote it, it has no framework annotations, and precision was not measured. It ranks failure modes; it does not rank products. The action it justifies is a real golden corpus (AD-11) before any analyzer is chosen.

### 2.2 Operational facts found while running them

- `scip-python` emits no enclosing ranges, so the caller of a reference must come from a syntax pass. `[TESTED]`
- `scip-typescript --infer-tsconfig` **writes `tsconfig.json` into the analyzed directory**. Run it on a staging copy. `[TESTED]`
- `scip-java` **runs the Maven build**, which executes repository code. It needs Workspace Trust and explicit consent. `[TESTED]`
- SCIP indexers work on whole projects, so the plan's per-file `git diff` sync cannot refresh this tier. Mark it stale and re-run it in the background or in CI. `[REVIEW]`
- The `tree-sitter-wasms` 0.1.13 bundle fails to load with `web-tree-sitter` 0.27.3. The official grammar packages load. `[TESTED]`
- TypeScript 7 is current (7.1.2) `[DOC]` and its compiler API differs from 6.x `[VERIFY]`, while `ts-morph` 29 bundles TypeScript 6.0.3. Do not build the extractor on the compiler API of the workspace.
- The local prototype in `.graph-rag-explorer/` (git-ignored) calls `npx @codegraph/cli`, which does not exist on npm, then silently returns invented `execute()` methods. **Never substitute synthetic data for a failed analyzer.** `[TESTED]` for the 404, `[CODE]` for the fallback.

### 2.3 Layered coverage design

| Tier | Purpose | Java | TS / TSX | JavaScript | Python | Runs |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T0 Inventory** | Every file, language, hash | all | all | all | all | Per sync |
| **T1 Syntax** (mandatory) | Definitions, scopes, imports, call sites | `web-tree-sitter` + `tree-sitter-java` | + `tree-sitter-typescript` (`.ts`, `.tsx`) | + `tree-sitter-javascript` | + `tree-sitter-python` | Per file, incremental |
| **T2 Resolved** (opt-in) | Exact symbols, overloads, implementations | `scip-java` | `scip-typescript` | `scip-typescript` | `scip-python` | Whole project, background or CI |
| **T3 Framework and protocol** | Cross-process links | Spring mappings, `@KafkaListener`, `KafkaTemplate`, `@Value`, `@FeignClient`, JPA, DI | JSX usage, hooks, `fetch`/`axios`, Express, Nest, Next routes | `require`, `module.exports`, Express | FastAPI, Flask, Django, Celery, Kafka, SQLAlchemy, settings | Per file, declarative queries |
| **T4 Test evidence** | Which code tests actually run | JaCoCo XML | LCOV | LCOV | `coverage.py` JSON | Import CI reports |

- Contracts beat heuristics. When OpenAPI, AsyncAPI, protobuf, GraphQL or SQL migrations exist, link through them.
- An aggregate coverage report says code is covered, not **which test** covers it. Test-level edges need per-test contexts.
- `graphify` or `codebase-memory-mcp` may be added as a second opinion with lower trust, never as the only source.
- **Merge rule:** contract or `RESOLVED` beats a unique syntax match, which beats tool inference, which beats LLM inference. Keep every assertion as evidence.
- **Degraded mode is visible:** `rag_check_freshness` reports the tier reached per language, unresolved call count, parse errors and T2 staleness.

---

## 3. Revised architecture spine

**Paradigm:** ports and adapters around a single-writer index service. The index is a **rebuildable cache** of the repository, never a system of record.

```mermaid
flowchart LR
    Webview[Webview UI] --> Host[Extension Host adapter]
    Agent[AI agent] --> Mcp[MCP adapter]
    CI[CI job] --> Cli[CLI adapter]
    Host --> Service[Index service process]
    Mcp --> Service
    Cli --> Service
    Service --> Core[Application core]
    Core --> Analyzers[Analyzer port: syntax, SCIP, rules, coverage]
    Core --> Redact[Redaction port]
    Core --> Store[Storage port]
    Store --> PGlite[PGlite, single owner]
    Store --> Postgres[PostgreSQL server]
```

Dependencies point inward to the core. Adapters never call each other or reach storage directly.

### AD-1: Prove before building `[ASSUMPTION]`

- **Binds:** all
- **Prevents:** months of work on unproven runtime assumptions
- **Rule:** No feature story starts until the Epic 0 exit criteria pass. Write a build-or-reuse decision that names what this adds over `graphify` and `codebase-memory-mcp`: cross-language protocol links, the redaction boundary, and integration with export and AI Chat.

### AD-2: One index service owns storage

- **Binds:** storage, MCP, CLI, extension
- **Prevents:** silent write loss (B2) and a frozen Extension Host (B3)
- **Rule:** PGlite runs only in a dedicated child process. It takes an exclusive OS-level lock, with stale-owner detection, before opening the data directory. All other processes are clients over an authenticated local socket. No SQL runs on the Extension Host thread. Data lives under the extension's global storage, not in the workspace. The CLI can start the service without VS Code.

### AD-3: Content-addressed facts, snapshot manifests

- **Binds:** schema, sync, enrichment
- **Prevents:** branch duplication, rename churn, developers overwriting each other (M4, M6)
- **Rule:** Per-file facts are keyed by `(repo_id, rel_path, content_sha, extractor_id, extractor_version)`. A snapshot (branch, commit, or a personal dirty overlay) is a manifest listing file versions. Summaries and vectors are keyed by `(chunk_sha, model_id, prompt_version)`. Cross-file links are resolved per snapshot. Unreferenced facts are garbage-collected.

### AD-4: Symbol identity includes a disambiguator

- **Binds:** all extractors, edges
- **Prevents:** overload collisions (B5) and two tools creating two nodes for one symbol
- **Rule:** Every symbol has a `symbol_key` of language, module, container, name and parameter signature. Extractors map their native identifiers (including SCIP symbols) to it. References that cannot be resolved are stored as unresolved, never attached to a guess.

### AD-5: Vocabulary is data, not `CHECK` constraints

- **Binds:** schema, extractors, UI
- **Prevents:** a schema migration for every new language or framework
- **Rule:** Entity and edge kinds live in registry tables with a namespace, such as `spring.bean`. Migrations are numbered, forward-only files with a checksum. A change of PostgreSQL major version or schema major version rebuilds the index.

### AD-6: Impact direction is declared per edge type, traversal is bounded

- **Binds:** blast radius, affected tests, call paths
- **Prevents:** B1 and B4
- **Rule:** Each edge kind declares where a change propagates.

| Edge | A change propagates from | Example |
| :--- | :--- | :--- |
| `CALLS`, `IMPORTS`, `INHERITS`, `IMPLEMENTS`, `READS_CONFIG`, `CALLS_REMOTE`, `CONSUMES_EVENT`, `READS_TABLE`, `TESTS`, `DOCUMENTS` | target to source | changed callee affects caller |
| `PRODUCES_EVENT`, `WRITES_TABLE`, `EXPOSES` (new: handler to endpoint), `CONFIGURES`, `DEPLOYS` | source to target | changed producer affects topic |

Traversal is breadth-first, deduplicated by node, with limits on depth, nodes and time, and it reports truncation. Interface dispatch needs one extra guard: after moving from an implementation to its interface, do not move back down to sibling implementations.

Sketch, **not yet executed**:

```sql
WITH RECURSIVE step(from_id, to_id) AS (
    SELECT e.target_node_id, e.source_node_id
    FROM snapshot_edges e JOIN rag_edge_kinds k USING (edge_type)
    WHERE e.snapshot_id = $1 AND k.propagates = 'to_source'
    UNION ALL
    SELECT e.source_node_id, e.target_node_id
    FROM snapshot_edges e JOIN rag_edge_kinds k USING (edge_type)
    WHERE e.snapshot_id = $1 AND k.propagates = 'to_target'
),
impact(node_id, depth) AS (
    SELECT unnest($2::text[]), 0
    UNION
    SELECT s.to_id, i.depth + 1
    FROM impact i JOIN step s ON s.from_id = i.node_id
    WHERE i.depth < $3
)
SELECT node_id, min(depth) AS depth FROM impact GROUP BY node_id;
```

Load-test it at realistic size. If the `step` set is too costly, iterate frontier by frontier in the service.

### AD-7: Analyzers are isolated, declared and never fake

- **Binds:** all analyzers
- **Prevents:** unconsented code execution, repository mutation, invented data
- **Rule:** Each analyzer declares languages, tier, whether it executes project code, and whether it needs the network. Analyzers that execute code or are external binaries require Workspace Trust and consent, run on a redacted or staged copy with a timeout and resource limits, and are pinned by version and checksum. No `npx --yes` or unpinned `uvx` at run time. Failure records a coverage gap.

### AD-8: Vector search has one query shape per model

- **Binds:** embeddings, hybrid search
- **Prevents:** silent sequential scans and mixed vector spaces (M3)
- **Rule:** One partial HNSW index per `model_id`, with a fixed cast. Queries are generated to match it exactly. Registering a model creates its index. CI asserts the plan uses the index. Lexical and graph search work with no embedding model.

### AD-9: Redaction applies at every exit

- **Binds:** storage, LLM prompts, MCP, AI Chat, export
- **Prevents:** B7, B8
- **Rule:** Parse original text in memory, so symbols and line numbers stay exact. Redact every string before it is persisted, embedded, logged, sent to a model or returned. Store redacted chunks in a `rag_chunks` table, and serve snippets only from it. There is one redaction implementation with a shared test corpus, with built-in secret detectors plus user rules. If it fails, nothing is emitted. Excluded files are never read by any analyzer.

### AD-10: No executable content from the repository

- **Binds:** rules, prompts, settings, Docker
- **Prevents:** B6, M8
- **Rule:** Repository rule files use a declarative format compiled to parameterized queries, with no raw SQL. Queries run under a read-only role with a statement timeout. Database host, credentials, data path, image and binary paths are machine-scoped settings. Generated Compose files live outside the workspace. Repository text shown to an LLM is labelled as untrusted data.

### AD-11: A golden corpus gates every extractor change

- **Binds:** analyzers, merge rule, blast radius
- **Prevents:** silent coverage regressions when a tool is swapped or upgraded
- **Rule:** A versioned corpus per language, with labelled symbols, edges and impact cases, including framework cases. CI reports precision and recall per language and tier, and fails on regression. Proposed floors `[ASSUMPTION]`: resolved tier recall 0.95 and precision 0.95; syntax tier recall 0.60 and precision 0.90.

### AD-12: One scope model everywhere

- **Binds:** schema, MCP tools, team tier
- **Prevents:** cross-repository and cross-tenant leaks (M1, M2, M5, M7)
- **Rule:** Every row and every request carries tenant, repository and snapshot. Composite foreign keys enforce it. Every MCP tool accepts an optional repository and rejects ambiguity. The team tier has real RLS policies with tests, and only CI writes shared baselines. Developers keep local overlays.

### AD-13: MCP through the official SDK

- **Binds:** MCP adapter
- **Prevents:** a hand-rolled protocol that drifts
- **Rule:** Use the official TypeScript SDK (v2 `@modelcontextprotocol/server`, 2.6.0 today), do not hand-write JSON-RPC. Revision `2026-07-28` removes the `initialize` handshake and protocol sessions, requires `server/discover`, the `Mcp-Method` and `Mcp-Name` headers, `resultType` on results and cache hints on `tools/list` `[DOC]`. Older-client support is a tested matrix, not an assumption. The local token is per service instance and never written into the workspace.

---

## 4. Adaptations to the original plan

| Original section | Action | Change |
| :--- | :--- | :--- |
| 1 Database choice | **Keep, conditional** | PostgreSQL stays the canonical contract. PGlite must pass Epic 0. If team sharing is not a real requirement, reconsider SQLite: it locks across processes natively. |
| 2 Architecture | **Change** | Insert the index service process (AD-2) |
| 3 Quality gates | **Change** | Flat ESLint config. Keep layering and complexity as errors. Make size budgets warnings with a ratchet, to avoid splitting files only to satisfy a counter. |
| 4 DDL | **Rework** | AD-3, AD-4, AD-5, AD-6, AD-8, AD-12. Add `rag_chunks`, `rag_snapshots`, `rag_snapshot_files`, `rag_edge_kinds`, `rag_evidence`. |
| 5 Contracts | **Change** | Extractor SPI declares capabilities (AD-7), returns coverage gaps, and supports whole-project analyzers, not only per-file |
| 6 MCP | **Change** | AD-13, scope on all tools, depth and time limits, snippets from redacted chunks |
| 7 Enrichment | **Defer** | After deterministic value. Unload only the models RAG loaded. A CPU load and free RAM guard needs platform-specific tests (load average is zero on Windows `[VERIFY]`). |
| 8 File map | **Regenerate** | After Epic 0. Do not fix 60 file names before the spikes. |
| 9 Epics | **Re-sequence** | Section 5 below |
| 10 Kickoff prompt | **Withdraw** | Wrong path, missing lint tooling, assumes the old schema |

**Cut for version 1:** starting and stopping Docker or servers from the extension (connect and show status only), data-directory copy migration (rebuild instead), the five-floor tower (one diagnostics page), Apache AGE, and Cytoscape.

---

## 5. Revised roadmap

| Epic | Scope | Exit criteria |
| :--- | :--- | :--- |
| **0 Prove** | Index service with lock; VSIX packaging on macOS, Windows, Linux; VS Code and Node floor; ESLint and a TS test runner; golden corpus v0; threat model in `_specs/`; build-or-reuse decision | Second writer is refused; host stays responsive during a heavy query; packaged VSIX runs PGlite; corpus runs in CI |
| **1 Walking skeleton** | T0 + T1 for TS/TSX/JS; snapshot schema; redaction; MCP `rag_search` and `rag_get_snippet` | An agent gets redacted, cited answers on this repository |
| **2 Language coverage** | T1 Java and Python; T2 SCIP; merge rule; freshness and coverage report | AD-11 floors met for all five file types |
| **3 Impact** | T3 rules and contracts; `EXPOSES`; bounded traversal; affected tests; T4 import | The plan's Kafka and REST scenarios pass end to end; latency targets met |
| **4 Hardened MCP** | Remaining tools; incremental sync; declarative architecture rules | Security tests for scope, redaction, limits |
| **5 VS Code UX** | Dashboard, diagnostics, query console, AI Chat bridge | Extension Development Host checks |
| **6 Semantics** | Embeddings, hybrid ranking, Ollama summaries | Retrieval evaluation beats lexical + graph alone |
| **7 Team tier** | Managed PostgreSQL, RLS, CI-published snapshots, SSO | Tenant isolation tests; SLOs live |
| **8 Graph canvas** | Cytoscape | Demand confirmed by users |

PGlite 0.6.4 is PostgreSQL 19 `[TESTED]`, while the plan names server versions 17 and 18. Run the storage tests against every supported engine. SQL/PGQ property graph syntax is not accepted by this PGlite build `[TESTED]`, so do not depend on it.

---

## 6. Security, operations and governance

### 6.1 Threat summary

Score is likelihood times impact. P0 is 16 to 25, P1 is 9 to 15. This is a seed, not the formal threat model, which Epic 0 must produce with named owners and due dates.

| Threat | L × I | Priority | Control | Verification |
| :--- | :---: | :---: | :--- | :--- |
| Malicious repository runs code through a build-executing indexer | 4 × 5 = 20 | P0 | AD-7 | Untrusted workspace test |
| Secret leaves through snippet, summary or log | 4 × 5 = 20 | P0 | AD-9 | Seeded-secret corpus on every exit |
| Repository rule file runs SQL | 3 × 5 = 15 | P1 | AD-10 | Hostile rule tests |
| Workspace settings redirect the database | 3 × 5 = 15 | P1 | AD-10 | Settings scope test |
| Prompt injection through repository text | 4 × 3 = 12 | P1 | Read-only tools, untrusted labelling | Injection cases |
| Cross-tenant read on shared database | 2 × 5 = 10 | P1 | AD-12 | RLS tests |
| Another local process calls the MCP endpoint | 2 × 4 = 8 | P2 | Token, `Origin` check, loopback or socket permissions | Negative tests |
| Tampered analyzer binary or package | 2 × 5 = 10 | P1 | Pinned checksums | Install test |

### 6.2 Service objectives `[ASSUMPTION]`

| Indicator | Target on a 100,000-node repository |
| :--- | :--- |
| Search latency, p95 | under 500 ms |
| Impact query, depth 4, p95 | under 1 s |
| Incremental syntax sync, 50 changed files | under 10 s |
| Extension Host blocked by RAG | never above 50 ms |

Local tier: structured logs and a diagnostics view, no content in telemetry, nothing sent off the machine by default. Team tier: Datadog APM, the SLOs above and alerting, and the organisation's single sign-on (FedID) rather than shared database passwords.

### 6.3 Technology radar

| Technology | Radar result |
| :--- | :--- |
| TypeScript | ADOPT |
| NodeJS | ADOPT, with exceptions |
| Managed PostgreSQL (AWS RDS, Aiven) | ADOPT |
| Neo4j | Cannot use (Watch), so the plan's exclusion is correct |
| Ollama, Semgrep | Not found: confirm before committing |
| PGlite, pgvector, Docker, Java, Python, Tree-sitter, SCIP, `graphify`, `codebase-memory-mcp`, MCP SDK, Cytoscape | **Not checked** |

No formal SIG Maturity Matrix check was run.

---

## 7. Decisions needed from the owner

1. Is shared team indexing required in the next year? It decides whether PostgreSQL is worth its cost over SQLite.
2. May the minimum VS Code version rise from 1.80? MCP and current tooling need a newer Node.
3. May the extension run project builds (`scip-java`) after consent, or is resolved Java analysis CI-only?
4. Build the graph, or wrap an existing tool and add only protocol linking and redaction?

## 8. Limits of this audit

- The PGlite results come from one macOS machine on Node 24. Windows, Linux and the VS Code runtime were not tested.
- PostgreSQL server tiers were not run.
- The analyzer comparison used 12 edges; see Section 2.1.
- Proposed SQL, latency targets and quality floors are untested.
- The test scripts and fixture were temporary and are not part of the repository. Epic 0 should recreate them as the golden corpus.
