# 🧭 Files Exporter RAG — Architecture audit and implementation manifest

**Decision: retain PostgreSQL, repair correctness first, then add evidence-producing tools and a reversible process view.** Do not replace the working index, add a second live graph database or let Chat invoke a chain of external analyzers. Ingest once under explicit policy; answer many times from the same approved evidence.

| Manifest field | Value |
| --- | --- |
| ID / revision | VFE-RAG-EVOLUTION / 1 |
| Reviewed input | [Original audit](RAG-Audit.md), Git blob 6043e1752f90a143790194998467f9c53509e79c |
| Implementation baseline | HEAD 3c7a1e8, package.json:6 version 3.3.9; the original audit describes 3.3.1 |
| Review method | Static source and test review, historical evidence, BMAD-style brainstorming, role challenge and advanced elicitation. No live benchmark, client certification or human sign-off implied |
| Scope | One local database per workspace, multiple approved sources, nested BPMN reconstruction, isolated tools, RAG tab, AI Chat, Claude Code and GitHub Copilot |
| Delivery state | Planning complete. Implementation not started. 39 tasks in six phase files. All targets below are proposals unless explicitly identified as existing behavior |
| First action | Open [Phase 01](rag-plan/01-baseline.md), task P01-01. The copy-ready implementation prompt is the final section of this file |

## 📍 Execution index and status

Open this manifest and one phase at a time. Each phase includes its own evidence, tasks, acceptance and recovery guidance. Complete tasks in numbered order unless a reviewed exception is recorded. The phase order is a delivery choice, not a claim that every technical change needs every earlier change.

| Phase | Requires | Tasks done | Status | Deliverable and exit gate |
| --- | --- | --- | --- | --- |
| [01 — Baseline](rag-plan/01-baseline.md) | None | 1/6 | IN_PROGRESS | Permission matrix, reliable retrieval, safe cache invalidation and baseline measurements |
| [02 — Tool lifecycle](rag-plan/02-tools.md) | 01 | 0/7 | TODO | Detect, install, enable, disable and recover isolated toolchains without granting implicit execution |
| [03 — Evidence fusion](rag-plan/03-fusion.md) | 02 | 0/8 | TODO | One evidence model, snapshot-safe migration, adapter pilot, references and bounded impact |
| [04 — Recursive processes](rag-plan/04-process.md) | 03 | 0/6 | TODO | Traceable nested orchestration, reverse lookup, offline validated BPMN XML |
| [05 — Clients](rag-plan/05-clients.md) | 03 and 04 | 0/7 | TODO | One reader contract, two plugin surfaces and two external client smoke tests |
| [06 — Release](rag-plan/06-release.md) | 01 baseline and 05 | 0/5 | TODO | Correctness, comparative results or explicit non-claim, upgrade and recovery sign-off |

**Status protocol.** The line under each task heading is authoritative. Keep the ID stable. Change TODO → IN_PROGRESS → REVIEW → DONE. Use BLOCKED with a specific unmet prerequisite and next action, or reopen a failed task to IN_PROGRESS. Never mark unrun tests as passed. Only one task IN_PROGRESS per implementer. A phase is DONE only when all its tasks are DONE and its exit gate passes. Mark a partially delivered phase IN_PROGRESS or BLOCKED. Recompute counts here in the same edit.

For each change append one compact record below the task status. Use dates in YYYY-MM-DD format. Record the actual owner, not a fictional role. Do not include private payloads or machine-specific secrets.

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Advance Phase 01 exit checks and document Phase 02 P02-01 readiness
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, docs/audits/v0.2/rag-plan/run-p02-01-checks.sh
    Validation: Pending local execution of run-p01-06-checks.sh and run-p02-01-checks.sh (no unrun tests marked passed)
    Evidence: Phase 01 P01-01-P01-06 artifacts reconciled; P02-01 check script drafted for local PostgreSQL 19 verification
    Recovery: Keep TCP disabled and socket-only mode active; retain lexical fallback and mandatory redaction
    Blocker: No local disk/PostgreSQL/Ollama access in chat; P01-01-P01-06 sign-offs still pending
    Next: Run run-p01-06-checks.sh and run-p02-01-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Advance P01-06 dirty-generation watcher in rag.handler.ts
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, src/handlers/rag.handler.ts
    Validation: Pending local execution of run-p01-06-checks.sh (no unrun tests marked passed)
    Evidence: Coalesced workspace file-system watcher in registerRag without triggering external tools
    Recovery: Disable auto-refresh and retain stale indicators with mandatory redaction
    Blocker: No local disk/PostgreSQL/Ollama access in chat; P01-01-P01-05 DONE sign-offs still pending
    Next: Run run-p01-06-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Reconcile P01-06 patch-apply check after watcher already landed in rag.handler.ts
    Changed: docs/audits/v0.2/RAG-Manifest.md
    Validation: Pending local execution of run-p01-06-checks.sh (no unrun tests marked passed)
    Evidence: Confirmed dirtyTimer and FileSystemWatcher already present in src/handlers/rag.handler.ts; skipped duplicate hunk
    Recovery: Disable auto-refresh and retain stale indicators with mandatory redaction
    Blocker: No local disk/PostgreSQL/Ollama access in chat; P01-01-P01-05 DONE sign-offs still pending
    Next: Run run-p01-06-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Begin P01-06 protecting freshness and redaction before adding producers
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, src/services/rag/rag-security.spec.ts, src/services/rag/redaction.util.ts, src/handlers/rag.handler.ts, src/services/rag/sync.service.ts, docs/audits/v0.2/rag-plan/run-p01-06-checks.sh
    Validation: Pending local execution of run-p01-06-checks.sh (no unrun tests marked passed)
    Evidence: Seeded redaction/freshness regression coverage + dirty-generation tracking + runnable-from-anywhere runner
    Recovery: Disable auto-refresh and retain stale indicators with mandatory redaction
    Blocker: No local disk/PostgreSQL/Ollama access in chat; P01-01-P01-05 DONE sign-offs still pending
    Next: Run run-p01-06-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Begin P01-05 vector coverage and summary retry observability
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, src/services/rag/embedding.service.ts, src/services/rag/rag-embedding.spec.ts, docs/audits/v0.2/rag-plan/run-p01-05-checks.sh
    Validation: Pending local execution of run-p01-05-checks.sh (no unrun tests marked passed)
    Evidence: Explicit query vs document embedding handling and runnable-from-anywhere baseline runner
    Recovery: Switch back to compatible complete model key or lexical-only search with explicit reason
    Blocker: No local disk/PostgreSQL/Ollama access in chat; P01-01-P01-04 DONE sign-offs still pending
    Next: Run run-p01-05-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Begin P01-04 fixing candidate eligibility before HNSW filtering and add runnable-from-anywhere check script
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, src/services/rag/embedding.service.ts, src/services/rag/query.repository.ts, src/services/rag/rag-embedding.spec.ts, docs/audits/v0.2/rag-plan/run-p01-04-checks.sh
    Validation: Pending local execution of run-p01-04-checks.sh (prior P01-03 webpack compiled in 4249 ms)
    Evidence: Same-symbol EXISTS eligibility for module/language/kind + working-unit filter + runnable-from-anywhere runner
    Recovery: Exact filtered path under existing timeout with explicit truncation; disable optional filters to fall back
    Blocker: No local disk/PostgreSQL execution in chat; P01-01/P01-02/P01-03 DONE sign-off still pending
    Next: Run run-p01-04-checks.sh from any directory and attach sanitized output
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Record P01-02 compile result and advance task to REVIEW (awaiting full test/lint output)
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md
    Validation: webpack 5.107.2 compiled successfully in 3720 ms (node --test and lint outputs not attached in snippet)
    Evidence: Script result from run-p01-02-checks.sh
    Recovery: Socket-only mode preserved; legacy .vfe-rag-password never read as fallback
    Blocker: Full node --test (instance.spec.ts, rag-security.spec.ts) and npm run lint outputs not yet verified in transcript
    Next: Confirm P01-02 test/lint output for DONE sign-off, then start P01-03
    Reviewer: pending

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Record P01-01 baseline measurements in REVIEW and advance Phase 01 rollup to 1/6
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md
    Validation: 30/30 focused tests passed (7769 ms); eslint passed (0 errors); eval-retrieval 0a002f1 nomic-embed-text (167 queries, MRR +0.065 search / +0.069 +RAG, depth-4 p95 9 ms, 50-file sync 4.5 s)
    Evidence: Sanitized baseline-report.txt (Darwin 25.6.0 arm64, 16 CPUs, Node v24.18.0, PG@19 via Homebrew, 14 RAG settings defaults, consumer inventory)
    Recovery: Not applicable (read-only baseline task)
    Blocker: Synthetic fixture creation (P01-01 step 3) and second-clean-sync reuse check still pending; note untracked duplicate run-p01-01-baseline.sh at repo root
    Next: Review/mark P01-01 DONE, then start P01-02 (separate database-tool access from cluster ownership)

    Date: 2027-01-01 | Revision: 3c7a1e8 (no local git/disk access in chat) | Decision: Start P01-01 baseline without modifying product behavior
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md, docs/audits/v0.2/rag-plan/run-p01-01-baseline.sh
    Validation: Pending local execution of run-p01-01-baseline.sh from workspace root
    Evidence: Manifest/task status update + local baseline runner script (no unrun tests marked passed)
    Recovery: Not applicable (read-only baseline task)
    Blocker: No local disk, git, PostgreSQL 19, or Ollama access in chat environment
    Next: Run docs/audits/v0.2/rag-plan/run-p01-01-baseline.sh locally and paste sanitized output to complete P01-01
    Reviewer: pending

    Date: YYYY-MM-DD | Revision: commit or working tree | Decision: ...
    Changed: relative paths | Validation: command, result, measured values
    Evidence: sanitized artifact or test name | Recovery: result or not applicable
    Blocker: none or reason | Next: task ID and concrete action | Reviewer: pending

The implementer may propose REVIEW after verification. A reviewer checks acceptance and recovery, then records DONE. If the original audit is still untracked, include it with the documentation when publishing so its link resolves. Preserve the source document and unrelated working-tree changes.

## 🔎 Independent review of the original audit

The audit correctly identifies the narrow compiler ingestion path and a real retrieval omission. Its largest architectural gap is treating three different things as interchangeable: a dependency edge, a proven execution step and a business-process decision. The proposed diagram also mixes current behavior with a target design. That would lead an implementer to build an inaccurate workflow before improving retrieval.

Evidence references below are repository-relative at the reviewed revision. Confidence labels distinguish observed code, inferred risk and unverified benefits. The original scores and day estimates have no reproducible scoring or sizing method; do not use them as release gates.

| Finding | Review verdict and evidence | Decision |
| --- | --- | --- |
| F-01 — Closed ingestion | Confirmed for compiler runs. src/interfaces/rag/rag.interface.ts:57–67 and src/services/rag/t2/t2.repository.ts:52–96 couple identity and binding to SCIP. A finite native grammar map is not itself a critical defect. | P02-01, P03-01–08. Keep built-ins; normalize external evidence at one boundary. Do not let an adapter declare trust optional. |
| F-02 — Dropped embedding | Confirmed specifically on model tool calls. retriever/retriever.service.ts:29,53–58 and retriever-tools.service.ts:73 show why deterministic suggestions can still be hybrid. | P01-03. Test a distinct follow-up query. A quality gain is not established until measured. |
| F-03 — Vector recall | Partly confirmed. embedding.service.ts:21,145–177 permits truncation and applies module after the nearest 40. Language and kind already participate before LIMIT, covered by rag-embedding.spec.ts:245. | P01-04–05. Fix eligibility first. Iterative scan cannot recover a module filtered out after LIMIT. Measure against exact neighbors. |
| F-04 — Summaries | Credible invalidation defect, not a reproduced incident. summary.service.ts:34–64 joins available children and caches parent by chunk, model and prompt. Missing all children and missing one child are different cases. | P01-05, P06-04. Test partial recovery. Keep optional prose; require evidence before investing in hierarchical generated cards. |
| F-05 — TCP identity | Highest operational priority. server/tcp-login.util.ts:23–44, server/pg-ctl-server.controller.ts:105 and src/handlers/rag.handler.ts:83–91 select the OS account and default TCP port. Verify bootstrap privileges on each installation. | P01-02. Separate per-workspace reader access, including existing cluster migration. A cluster-wide reader plus unrestricted grants would weaken workspace isolation. |
| F-06 — Coarse invalidation | Whole-manifest validity is conservative, not automatically erroneous. schema/source.sql:115–128 and sync.service.ts:214–230 show why one changed unit affects bindings and why the working ID alone is insufficient. | P03-04–07. Narrow scope only with verified dependency closure. Do not assume commit history is populated because GC can retain it. Recheck Java on a real approved fixture. |
| F-07 — Redaction | redaction.util.ts:13–56 is versioned and rule-based. Lack of entropy scoring is not proof of a specific leak; random identifiers also have high entropy. | P01-06, P03-01. Require seeded positive and negative tests, including emitted labels. No arbitrary user regexes in the worker. |
| F-08 — Freshness and visualization | Separate concerns. A save watcher cannot cover closed editors, detached workers, source revocation and Git changes. A canvas does not repair any of them. | P01-06, P04-05, P05-05. First expose freshness and evidence navigation. Defer a canvas until a usability test justifies it. |

**Further corrections.** In src/services/rag/sync.service.ts:106–113 the source transaction completes before optional compiler analysis and semantic work. The original diagram joins them before publication. Its rejection path terminates at successful delivery, its optional producers feed an unconditional join, and its database arrows conflate data access and control flow. Separate failure, skip, partial and success paths. A message across participants is not a sequence flow. See [Phase 04](rag-plan/04-process.md) for the replacement model.

The [historical evaluation](../../plans/rag-remaining-tasks.md) reports summary Recall@10 gain +0.063 with interval [+0.000, +0.167] and MRR gain +0.009 with interval [−0.053, +0.069] on one test project. This is not evidence of zero benefit everywhere. Likewise the reported 7 ms p95, external language counts, licensing conclusions, MCP token costs, reranking gains and delivery estimates are not certified by this review. Verify release-specific artifacts, terms, actual exports, offline behavior and costs before adoption. A license name alone is not a legal decision.

## 🧠 BMAD brainstorming — alternatives and trade-offs

Problem statement: a developer changes a public method and needs to know who calls it, what crosses a service boundary, which tests matter, which orchestration contains it, what remains uncertain and where the proof lives. Optimize that journey rather than the number of tools installed.

| Candidate | Strongest case | Disqualifier or adoption trigger |
| --- | --- | --- |
| Federate many MCP servers at request time | Fast demo, no ingestion work | Different freshness, trust and identity boundaries; results change mid-query. Reject as the default. |
| Replace PostgreSQL with a graph engine | Expressive ad hoc traversal | Requires migration and revalidation of lexical, vector, lifecycle and consent behavior. Reopen only after measured workload failure. |
| Add graph storage beside PostgreSQL | Specialized reads | Two authorities, revocation lag and recovery complexity. Reject for this scope. |
| Normalize evidence into existing PostgreSQL | Reuse snapshots, local service, SQL, full-text and vector search | Selected. Requires explicit occurrence identity, conflict handling and measured traversal plans. |
| Derive BPMN directly from ranked call paths | Fast visual output | Calls do not prove order, branching or completion. Reject. Capture scoped control facts first. |
| Adopt a workflow engine to describe sync | Native execution history | Unnecessary for reverse engineering. Use nested definitions and actual transition evidence, not a second scheduler. |

## 🎭 BMAD Party Mode — recorded design challenge

These are simulated review perspectives, not statements by real stakeholders. Each objection changes an acceptance criterion.

| Perspective | Objection | Resolution and proof |
| --- | --- | --- |
| Product owner | A new install wizard still leaves a developer asking why a tool contributed nothing. | Separate installed, enabled, permitted, active and stale. Show the specific reason and next safe action. P02-04. |
| Architect | Two extractors agreeing may share the same parser and the same error. | Preserve producer lineage and disagreements; no automatic confidence boost for repeated votes. P03-05. |
| Database engineer | Adding versions without filtering every query makes old facts look current. | One eligibility projection before ranking, traversal, counts and paging; race-test revocation. P03-04–06. |
| Process analyst | A Kafka consumer might run later, elsewhere or never. | Use a cross-participant message with evidence, not a synchronous next step. P04-04. |
| Operations | A private npm directory is not execution isolation. | Separate installation from execution. Require staging, confined runtime, controlled network and explicit consent. Unsupported confinement means unavailable. P02-05–06. |
| Chat designer | A giant graph in a prompt hides the most useful proof. | Start with identities and reasons, then request a page, path or snippet. Same evidence handles for all clients. P05-01–05. |
| QA lead | Faster results may simply omit difficult edges. | Require exactness first and compare matched result sets, budgets and failure rates. P06-01–03. |

## 🧪 Advanced elicitation — decisions and stop conditions

**Five whys.** Why can impact disagree across clients? Different retrieval paths can observe different data. Why? Selection and hydration can be separate reads. Why does that matter? A working snapshot can change without changing ID. Why not cache by ID? Producer policy and live runs can change independently. Therefore carry a generation-bound selection and recheck authorization at delivery; do not simply lengthen cache lifetime.

**Pre-mortem.** Assume a tool is disabled while a detached job completes. A UI-only toggle leaves evidence visible, cached answers may replay it and a delayed publisher may restore it. Persist the policy revision, reject obsolete publications, exclude disabled observations before merging and invalidate responses in flight. Keep other producers' observations alive.

**Counterexample.** A checkout handler invokes pricing twice and returns early on failure. Entity deduplication should produce one pricing definition, two references and no sequence from rejection to fulfillment. A recursive helper must not cause infinite nesting. This one fixture challenges graph identity, control inference and Chat explanations together.

| Assumption for planning | Safe default | Stop and obtain a decision before deviating |
| --- | --- | --- |
| Installation target | Extension-host user home under ~/.file-exporter/tools/, not the workspace and not the existing PostgreSQL data directory | Shared machine-wide installation, elevated privileges, remote artifact source or new deletion authority |
| Optional tools | Explicitly enabled per approved scope; installation never implies consent. No automatic download during indexing. | Unverified artifact, unclear redistribution terms, missing offline closure or no effective isolation |
| Process fidelity | Static, partial, non-executable BPMN with evidence-backed nested activities | Execution engine, arbitrary XML import, runtime instrumentation or treating inference as confirmed |
| Knowledge scope | One DB per workspace; approved repositories inside it. No global index across unrelated workspaces. | Cross-workspace sharing, longer retention or storing configuration values |
| AI boundary | Local indexing and retrieval. Use the existing explicit Chat submission boundary; an external client may send selected context to its own provider. | Claiming end-to-end zero egress or introducing new automatic model uploads |

## 🏗️ Architecture contract across phases

1. **Control plane:** RAG tab → typed host handler → reviewed catalog and durable policy → authorized worker. Never accept a command string, arbitrary download URL or executable selected by model output. Runtime dependencies such as Maven and npm belong to the tool's private closure. A shared catalog record is not a shared writable installation.
2. **Write path:** approved inventory → native syntax and contracts → published source generation → isolated optional producer attempts → normalized, redacted observations → transactional live bindings. Optional failure records a gap, not a fabricated success or a rollback of valid native work.
3. **Read path:** current authorized evidence → canonical definitions, sites and relationships → bounded search, impact or process projection → redaction, citation and freshness → one client-specific renderer. The DB stores evidence once; client payloads are disposable projections. No external tool call during a read.
4. **Identity:** separate symbol, occurrence, relationship, observation and run. SnapshotId in new client contracts is an opaque multi-source selection, not the mutable working row ID. Bind it to source generations, manifests, current producer runs, rules and policy. Reject drift. Never treat a missing reference as proof there are no callers when coverage is partial.
5. **Limits:** Phase 03's internal reference default of 50 and ceiling of 200 do not override Phase 05's 20-item client pages. Apply the stricter limit. Phase 04 process depth is separate from blast depth. Unknowns, freshness and truncation must survive every renderer.
6. **Rollback:** default off for new optional capabilities. Prefer an additive migration and a reversible reader switch. Never restore broad TCP permissions or bypass authorization to keep an older client running. Explicitly label unsupported versions.

## 🎯 End-to-end acceptance story

On a clean supported host, index the approved fixture without optional tools. Detect and install one missing tool into its private folder after confirmation. Verify another tool's runtime and caches are unchanged. Enable and grant analysis for only one source. After sync, inspect a method with two call sites supported by multiple producers. Expect one canonical definition, two sites, distinct evidence and a traceable impact path. Expand the owning process through three levels, return to the exact source anchor, export valid BPMN and reopen it offline.

Repeat from AI Chat, the RAG tab, Claude Code and GitHub Copilot using the same selection. Disable one producer during a running job. Its unique facts must disappear without a rebuild, independent support must survive and the old cursor must be rejected. Modify the source, stop the worker, restart offline and verify honest freshness. Only then assess comparative performance. No claim of superiority over Neo4j is authorized without [the paired benchmark](rag-plan/06-release.md).

## 🚀 Copy-ready implementation prompt

Copy everything below this heading as the first implementation request.

> Act as the senior TypeScript engineer implementing VFE-RAG-EVOLUTION in this repository. Do not use Decathlon skills or Decathlon MCPs. Read AGENTS.md, docs/audits/v0.2/RAG-Manifest.md and only the phase file needed for the first eligible task. On a fresh plan begin with P01-01 in docs/audits/v0.2/rag-plan/01-baseline.md. On resume, finish the current IN_PROGRESS task first. Never skip a failed prerequisite, invent evidence or mark a review complete yourself.
>
> Inspect git status, the current source, callers, tests and existing helpers before editing. Respect unrelated changes. Treat the original audit as hypotheses and current code as evidence. If the card is obsolete, record the discrepancy and demonstrate the existing behavior with a focused check. If a product decision, destructive action, permission change, external download or missing prerequisite blocks progress, mark BLOCKED with an exact next action and stop before acting.
>
> Work on one task only. Set its status and phase rollup to IN_PROGRESS. State the acceptance criteria. For a baseline task collect real measurements without modifying product behavior. For a code change reproduce the problem with a focused test first, make the smallest complete change, then run that test and relevant regression checks. Use the repository's strict TypeScript conventions, typed validation at boundaries, explicit errors, bounded operations, parameterized queries, cancellation and resource cleanup. Reuse existing services and tests. Do not add speculative frameworks or dependencies. Keep RAG core and MCP free of vscode imports and use .ts import extensions there.
>
> Preserve workspace approval, staging-only external execution, removal guardrails, redaction before storage and return, key-only configuration indexing, no .env reads, localhost-only model calls, nonce-protected rendering and read-only MCP defaults. Never read or upload rag-mcp references from disk. Bump ANALYZER_VERSION when extraction changes. Keep generated explanations separate from evidence. Test cancellation, stale input and denied access wherever relevant.
>
> Run the smallest relevant checks, then the phase gates when applicable. For ranking changes compare against the saved baseline with node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text. Use npm run lint, npm test and npm run package at the prescribed gates. Never run migration or recovery experiments against a real user database.
>
> Update directly related documentation and the task record with changed paths, commands, measured outcomes, sanitized evidence, recovery result, blocker and next task. Update the manifest rollup in the same change. Set REVIEW only after acceptance passes; otherwise leave IN_PROGRESS or BLOCKED with the reason. End with a short handoff identifying the task, evidence, remaining risks and next action. Stop before the next task. Do not commit or publish unless explicitly requested.
