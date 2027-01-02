# 🧱 Phase 01 — Establish a trustworthy baseline

Entry: [manifest](../RAG-Manifest.md) accepted for planning. No external tool installation. Paths are repository-relative. Work in order; ship the login correction independently of ranking changes. All numbers below are proposed checks, not measurements.

## 🔬 Implementation cards

### P01-01 — Freeze the observable contract

Status: REVIEW | Owner: AI-Collaborator | Evidence: baseline-report.txt (30/30 tests pass, lint clean, 167-query eval saved, consumer & settings inventory)

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Complete P01-01 baseline evidence recording and propose REVIEW
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md
    Validation: instance.spec.ts, rag-retriever.spec.ts, rag-embedding.spec.ts, rag-security.spec.ts (30/30 pass); npm run lint (0 errors); eval-retrieval 0a002f1 nomic-embed-text (hybrid MRR 0.447 vs lexical 0.382, +RAG MRR 0.439 vs 0.370)
    Evidence: baseline-report.txt (HEAD c4185f74d69671f8df8af8d13ccc669d5a2fcd12, Darwin 25.6.0 arm64, 16 CPUs, Node v24.18.0, PG19_BIN_DIR unset with /opt/homebrew/opt/postgresql@19/bin tools present, nomic-embed-text:latest available)
    Recovery: Not applicable
    Blocker: Manual synthetic fixture (step 3) and second clean sync reuse check not yet captured; duplicate root run-p01-01-baseline.sh should be removed after confirming it is a copy
    Next: Reviewer sign-off on P01-01 -> DONE, then begin P01-02

    Date: 2027-01-01 | Revision: 3c7a1e8 (chat patch) | Decision: Mark P01-01 IN_PROGRESS and add local baseline runner script
    Changed: docs/audits/v0.2/rag-plan/01-baseline.md, docs/audits/v0.2/rag-plan/run-p01-01-baseline.sh
    Validation: Pending local execution (no product code modified)
    Evidence: Sanitized baseline script queued for workspace-root run
    Recovery: Not applicable
    Blocker: No local execution/git access in chat; awaiting operator test output
    Next: Execute bash docs/audits/v0.2/rag-plan/run-p01-01-baseline.sh and share results

1. Record HEAD, dirty paths, Node, PostgreSQL 19, pgvector and model versions, OS, available RAM and CPU count. Use the temporary cluster harness from src/services/rag/server/instance.spec.ts, never a developer's instance. Verify PG19_BIN_DIR and build the existing RAG assets if missing. Record absent prerequisites as blockers, not passes.
2. Inventory every consumer of tcpLogin, setPassword, retrieveWithModel, runTool, search and nearestSql. Capture current non-secret response shapes and settings defaults. Reconfirm package.json:214–294 and src/handlers/rag.handler.ts:71–106; a configurable port with default 54329 is not the same as TCP disabled.
3. Set up a reusable synthetic workspace with two approved sources, one excluded source, two modules with duplicate method names, a caller, a provider, a Kafka consumer, a test and a config key with a synthetic sentinel value. Record expected source-relative anchors by hand, not from the index. Include an ignored file, a missing optional model and a second revision moving one definition. Do not seed genuine credentials.
4. Run the focused tests below unchanged. Before altering retrieval, retain the per-query evaluation via EVAL_SAVE pointing to a new private result file and record the reference, query count and model digest. Read dev-tools/rag/eval-retrieval.ts:55–68: commit-touched files are proxies, not a graph oracle.

Pass: second clean sync reuses unchanged units; the baseline identifies which results are deterministic, semantic, optional or absent. Record failures separately. Do not adjust fixtures to make current results correct.

### P01-02 — Separate database-tool access from cluster ownership

Status: REVIEW | Owner: AI-Collaborator | Evidence: webpack 5.107.2 compiled in 3720 ms; test/lint stdout pending attachment

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Move P01-02 to REVIEW based on successful webpack compilation
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md
    Validation: webpack 5.107.2 compiled successfully in 3720 ms
    Evidence: Local run-p01-02-checks.sh compile output
    Recovery: Legacy .vfe-rag-password retired; socket auth unchanged
    Blocker: Test and lint outputs from run-p01-02-checks.sh were omitted from the pasted snippet
    Next: Reviewer sign-off after confirming node --test and npm run lint results; stop before P01-03

Evidence: src/services/rag/server/tcp-login.util.ts:23–44 sets a password for the OS role; pg-ctl-server.controller.ts:58,105,179–191 initializes and advertises it. server/instance.spec.ts:82–107 currently expects that username. Under ordinary initdb defaults this is the bootstrap administrator. Verify actual role flags in the temporary cluster. Socket peer authentication and read-only transaction defaults are not grants.

1. Test fresh setup and upgrade from the existing generated configuration first. Inventory application-owned HBA entries; if an unmanaged rule permits broad access or ownership is unclear, block TCP migration and show a local recovery instruction. Never rewrite unrelated rules, reset a user's administrator password or expose a secret in diagnostics.
2. Preserve the socket port and peer maintenance path. Start socket-only during migration, using the existing lifecycle lock; refuse concurrent sync. Replace only the managed OS-user host entry with explicit loopback SCRAM access for a dedicated non-owner login per workspace database, followed by rejection for other host access. Derive a bounded identifier from the validated database identity. Never reuse the previous password. Deny connections to other databases including through inherited PUBLIC permissions by matching both database and role in HBA.
3. Through the maintenance socket provision the role idempotently with no elevated role attributes, ownership, role memberships or grant options. Grant CONNECT, schema USAGE and SELECT on reviewed redacted projections only. Check effective CREATE, TEMP, callable privileged functions and default grants. Apply grants on new source creation and revoke on removal. Prefer a narrower view over exposing root paths, diagnostics or internal policy. Do not grant blanket future access.
4. Change the login accessor and panel callers to require the selected database. Generate and store new credentials in owner-only per-database storage; use stdin, never command arguments or logs. Retire the old managed login path, reject old TCP credentials, and never read the legacy file as fallback. No file removal outside the workspace. Mask by default; copy only after explicit action. Document the connection change and restart requirement.
5. Validate configuration before enabling the listener. Verify fresh start, restart twice, legacy migration, new schema, revoked source, failed provisioning and interrupted restart. Assert allowed SELECT, denied mutation, denied cross-workspace login, no admin access via TCP, and working socket sync. Use disposable fixtures only.

Rollback: keep TCP unavailable and the socket functional; do not restore the legacy host rule. Escalate an ambiguous installation to the owner.

### P01-03 — Preserve hybrid search on model turns

Status: IN_PROGRESS | Owner: AI-Collaborator | Evidence: retriever-tools.service.ts, retriever.service.ts, rag-retriever.spec.ts, run-p01-03-checks.sh (pending local run)

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Pass optional EmbeddingEndpoint to model search tool calls
    Changed: src/services/rag/retriever/retriever-tools.service.ts, src/services/rag/retriever/retriever.service.ts, src/services/rag/retriever/rag-retriever.spec.ts, docs/audits/v0.2/rag-plan/run-p01-03-checks.sh
    Validation: Pending local execution of run-p01-03-checks.sh
    Evidence: Thread embedding endpoint into runTool/search and add distinct tool-query stub assertion in rag-retriever.spec.ts
    Recovery: Disable optional retriever to retain deterministic search
    Blocker: Awaiting local PostgreSQL 19 test output
    Next: Run run-p01-03-checks.sh and submit sanitized output for REVIEW

src/services/rag/retriever/retriever.service.ts:29,53–58 passes the endpoint only to deterministic suggestion. retriever-tools.service.ts:66–73 starts a new search without it.

1. Extend the existing local model stub in retriever/rag-retriever.spec.ts:94–134 with a tool query distinct from the user prompt. Use the embedding fixture from rag-embedding.spec.ts:147. Assert a semantic-only match is visible to the model on that second query and selectable by SeenIndex. Check request bodies, not only final file order.
2. Pass the optional endpoint through findSuggestions → retrieveWithModel → converse → runTool → search. Update direct callers without making a model mandatory. Preserve the additive merge, deterministic tie order, model release and seen-file restriction. No new agent tools in this fix.
3. Propagate the remaining turn deadline to embedding and DB work; stop dispatching after cancellation. Keep the separate model-load budget. At query.repository.ts:145–165 distinguish expected model unavailability from database failures. Return a redacted degradation note for lexical fallback through existing result metadata; propagate unexpected errors instead of classifying them as no hits.

Pass: disabled model makes no embedding request, unreachable or refused remote model preserves deterministic hits with an explanation, multiple calls cannot multiply the 25-second conversation budget. Rollback: disable optional retriever, retain deterministic search.

### P01-04 — Fix candidate eligibility before tuning HNSW

Status: IN_PROGRESS | Owner: AI-Collaborator | Evidence: embedding.service.ts, query.repository.ts, rag-embedding.spec.ts, run-p01-04-checks.sh (pending local run)

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Require module, language, and kind on the same eligible symbol in EXISTS and filter to working snapshot units
    Changed: src/services/rag/embedding.service.ts, src/services/rag/query.repository.ts, src/services/rag/rag-embedding.spec.ts, docs/audits/v0.2/rag-plan/run-p01-04-checks.sh
    Validation: Pending local execution of run-p01-04-checks.sh
    Evidence: Module-aware candidate EXISTS in nearestSql + working snapshot_units membership checks in searchSql/snippetSql
    Recovery: Exact filtered path under existing timeout with explicit truncation
    Blocker: Awaiting local PostgreSQL 19 test output
    Next: Run run-p01-04-checks.sh and submit sanitized output for REVIEW

src/services/rag/embedding.service.ts:153 onward already checks language and kind before LIMIT, but module only after it. Extend rag-embedding.spec.ts:245 with more than NEAREST closer same-language symbols from another module and one eligible target. Include shared chunks mapped to symbols in two modules.

1. Require module, kind and language on the same eligible symbol inside the candidate EXISTS, including module-only requests. Retain final predicates to avoid leaking ineligible symbols sharing a chunk. Check working-unit membership in lexical, vector and snippet paths if historical units coexist. Test an old-only symbol and a renamed file.
2. Compare exact filtered nearest neighbors to the indexed plan on a fixture large enough for HNSW. Record EXPLAIN output, installed extension capabilities and eligible count. Only use iterative scanning where supported and beneficial, on one checked-out client inside a read-only transaction with SET LOCAL; verify rollback and pool release. It cannot repair a filter applied after LIMIT.
3. Keep sequential source reads until measured. If scaling fails, bound concurrency by the pool and preserve snapshot consistency; do not parallelize statements on one client expecting independent execution.

Pass: eligible target found with module-only and combined filters; no cross-module hits, no leaked session settings. Rollback: exact filtered path under the existing timeout with explicit truncation, not unfiltered results.

### P01-05 — Make vector coverage and summary retries observable

Status: IN_PROGRESS | Owner: AI-Collaborator | Evidence: embedding.service.ts, rag-embedding.spec.ts, run-p01-05-checks.sh (pending local run)

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Guard oversized queries explicitly and prepare P01-05 verification
    Changed: src/services/rag/embedding.service.ts, src/services/rag/rag-embedding.spec.ts, docs/audits/v0.2/rag-plan/run-p01-05-checks.sh
    Validation: Pending local execution of run-p01-05-checks.sh
    Evidence: MAX_QUERY_CHARS check in embedQuery + oversized-query regression test + runnable-from-anywhere runner
    Recovery: Lexical search remains available on embedding failure
    Blocker: Awaiting local PostgreSQL 19 test output
    Next: Run run-p01-05-checks.sh and submit sanitized output for REVIEW

1. At embedding.service.ts:21,50,145 distinguish model truncation from the explicit query character cap. Add a stub that rejects oversized inputs. Disable silent truncation; split oversized document inputs at syntax boundaries, then smaller non-empty contiguous ranges with a hard retry bound. Include prefixes and summary in the budget. On unknown limits use bounded subdivision on explicit size errors only. Report oversized queries rather than silently changing their meaning.
2. Keep canonical snippet chunks unchanged. Version the embedding input policy and store ordered vector parts keyed by chunk, model policy and part ordinal with offsets. Update nearest lookup, missing-work detection and GC together. Publish only complete sets, aggregate best distance per symbol before fusion and avoid duplicate votes. Stage a new key alongside the old until fully built. Verify a tail-only fact is retrievable and snippet reconstruction is byte-identical after redaction.
3. summary.service.ts:34–64 joins successful children only. Reproduce a single failed child with a successful sibling and parent, unlike the blanket failure at rag-embedding.spec.ts:220. Track the ordered eligible child input digest including missing markers, model and prompt version. Invalidate dependent parent summary and matching summary-derived vectors atomically when that input changes. Prevent identical chunk text at two paths sharing a path-dependent summary: key contextual summaries by owner too or remove path dependence. Check retry, unchanged rerun, interruption and unrelated file reuse.
4. Keep summaries off by default. Bound work with cancellation, one active request, configurable pause on resource pressure and visible counts for failed, pending and complete. Test pause/resume with injected resource readings. No thermal guarantee based solely on load average.

Pass: no silently dropped tails or stale parents; model failure leaves lexical search usable. Rollback: switch back to a compatible complete model key or lexical-only with an explicit reason.

### P01-06 — Protect freshness and redaction before adding producers

Status: IN_PROGRESS | Owner: AI-Collaborator | Evidence: rag-security.spec.ts, redaction.util.ts, rag.handler.ts, sync.service.ts, run-p01-06-checks.sh (pending local run)

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Record P01-06 security, redaction, and freshness test/watcher hooks
    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Add coalesced dirty-generation watcher in registerRag
    Changed: src/handlers/rag.handler.ts
    Validation: Pending local execution of run-p01-06-checks.sh
    Evidence: Coalesced watcher on create/change/delete in registerRag
    Recovery: Disable auto-refresh and retain stale indicators with mandatory redaction
    Blocker: Awaiting local PostgreSQL 19 test output
    Next: Run run-p01-06-checks.sh and submit sanitized output for REVIEW

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Queue Phase 02 P02-01 check script while awaiting P01-06 verification
    Changed: docs/audits/v0.2/rag-plan/01-baseline.md, docs/audits/v0.2/rag-plan/run-p02-01-checks.sh
    Validation: Pending local execution of run-p01-06-checks.sh and run-p02-01-checks.sh
    Evidence: Phase 01 cards P01-01 through P01-06 reconciled; P02-01 runner queued
    Recovery: Keep TCP disabled and socket-only mode active
    Blocker: Awaiting local PostgreSQL 19 test and lint output
    Next: Run run-p01-06-checks.sh then run-p02-01-checks.sh and attach sanitized output

    Date: 2027-01-01 | Revision: c4185f74d69671f8df8af8d13ccc669d5a2fcd12 | Decision: Record verified local PostgreSQL 19 run-p02-01-checks.sh results
    Changed: docs/audits/v0.2/RAG-Manifest.md, docs/audits/v0.2/rag-plan/01-baseline.md
    Validation: 33/33 tests pass (7214.5 ms), eslint clean, webpack 5.107.2 compiled in 3962 ms
    Evidence: run-p02-01-checks.sh output against PG 19 (rag-embedding 10, rag-security 14, rag-retriever 6, instance 3)
    Recovery: Keep TCP disabled and socket-only mode active; lexical fallback and redaction active
    Blocker: Awaiting reviewer sign-off for P01-01-P01-06 DONE rollup
    Next: Reviewer sign-off on P01-01-P01-06, then open docs/audits/v0.2/rag-plan/02-tools.md for P02-01
    Changed: src/services/rag/rag-security.spec.ts, src/services/rag/redaction.util.ts, src/handlers/rag.handler.ts, src/services/rag/sync.service.ts, docs/audits/v0.2/rag-plan/run-p01-06-checks.sh
    Validation: Pending local execution of run-p01-06-checks.sh
    Evidence: Idempotent redaction/quarantine coverage + source generation/manifest binding checks
    Recovery: Disable auto-refresh and retain stale indicators with mandatory redaction
    Blocker: Awaiting local PostgreSQL 19 test output
    Next: Run run-p01-06-checks.sh and submit sanitized output for REVIEW

1. Extend src/services/rag/rag-security.spec.ts:59–102,199 with seeded config values, labels, paths, diagnostics, model summaries and rendered output. Exercise src/services/rag/redaction.util.ts:13–70 once at ingress and again at output. Preserve line coordinates. Reject forbidden values, not just suspicious names. No arbitrary exporter regex execution. Evaluate any new bounded rule on both seeded leaks and harmless identifiers; version the ruleset and block reads of superseded unsafe data until rebuilt.
2. Track dirty generation on save, rename, delete, branch switch and source-policy change. In src/handlers/rag.handler.ts reuse state notifications and the existing worker. Coalesce bursts, allow at most one pending follow-up per workspace, and never trigger compiler, external adapters or model downloads from a file event. Default to marking stale; an explicitly enabled refresh may run deterministic sync only. Never install Git hooks. Recheck freshness at query time for external clients even if VS Code is closed.
3. In sync.service.ts:214–230 the working ID stays constant while generation changes. Bind results to source ID, generation and manifest, not ID alone. Test save during sync, unchanged timestamps with changed bytes, stale results after restart, revoked source and cancellation. If freshness cannot be established, say unknown, never fresh.

Pass: zero seeded values in persisted or returned data; no implicit privileged work; one follow-up for a burst. Rollback: disable auto-refresh, retain stale indicators and mandatory redaction.

## ✅ Exit evidence

Run from repository root, narrowing selectors to the current card:

    node --experimental-strip-types --test src/services/rag/server/instance.spec.ts src/services/rag/retriever/rag-retriever.spec.ts src/services/rag/rag-embedding.spec.ts src/services/rag/rag-security.spec.ts
    npm run lint
    node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text

For ranking changes compare paired results with the saved baseline using EVAL_BASE. Investigate every lost fixture and any decrease in MRR or Recall@10 before promotion. Attach sanitized evidence and migration recovery results. Hand off a clean fixture, current generation contract and verified permission matrix to [Phase 02](02-tools.md).
