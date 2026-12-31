# 🧰 Phase 02 — Control and provision local RAG tools

## 🎯 Entry gate and outcome

Start after Phase 01 records the baseline commit, fixtures, environment, coverage, query results and timing measurements. Reuse those fixtures unchanged, including an installation with existing SCIP results. Record differences against that commit, not against the audit's estimates. Block rollout if a machine with no optional tools cannot sync and query the baseline corpus.

Deliver one Tools section in the RAG tab. A user can see what is available, decide what may contribute, install a missing tool with its entire runtime, and withdraw permission without rebuilding or losing historical evidence. Installation, enablement and permission to analyze a source are three different decisions. None implies either of the others.

The boundary comes from docs/audits/v0.2/RAG-Audit.md:109–120,143,158–188: F-01 identifies a closed compiler pipeline. This phase owns tool identity, availability, policy and safe execution. Phase 03 owns generic evidence ingestion and reconciliation. Do not turn the existing Graphify scripts into an installer, start another MCP server, change ranking or advertise an adapter merely because its executable exists.

## 🗂️ Implementation sequence

### P02-01 — Define the reviewed tool and runtime catalog

Status: TODO | Owner: — | Evidence: —

Start at src/interfaces/rag/rag.interface.ts:57–75 and src/services/rag/t2/indexers.service.ts:10–41. Keep the three SCIP preparation routines and language mappings. Add a packaged, immutable catalog under src/services/rag/tools/ and shared types under src/interfaces/rag/. Keep VS Code imports in handlers and use explicit .ts imports in RAG core.

Each entry specifies stable ID, purpose, supported languages, adapter ID and version, executable entry point, fixed probe arguments, exact upstream version, license, publisher, supported platform and architecture tuples, archive type, approved HTTPS origin and URL, byte limits, SHA-256, signature requirements and exact runtime dependencies. Pin transitive artifacts too. Record release verification evidence and license review with each catalog change. Reject cycles, duplicate IDs, mutable tags, unknown origins, incomplete checksums and unsupported combinations before any request.

Model JDK, Maven, Node, npm and any required Python distribution as separately pinned dependencies, not independent evidence producers. List codebase-memory-mcp, Graphify code-only and code-graph-rag as planned until each has a reviewed distribution, confined runner and Phase 03 adapter. Disable their actions with a reason. Test a shared dependency resolving once, a dependency cycle, a missing platform artifact and a catalog with no optional entries.

### P02-02 — Discover existing installations without running repository code

Status: TODO | Owner: — | Evidence: —

Replace the configured-path-or-PATH lookup in src/services/rag/t2/indexers.service.ts:43–67 with a common resolver used by the host and worker. Inspect an explicit user-level choice first, then a verified managed release, then absolute PATH directories. Ignore workspace overrides, relative paths and empty entries. Report a broken explicit choice rather than silently substituting another executable.

Canonicalize all indexed roots, candidate paths, interpreters and runtime dependencies. Reject sources and their descendants using platform-aware component boundaries, including aliases and symlinks. Exclude workspace-local wrappers. Check file type, permissions, ownership, release identity and compatible runtime closure. Show unknown existing binaries as unverified; never execute them just to render the tab. Require user selection, approved identity, trust and confinement before a bounded version probe in an empty private working directory. Cap probes at five seconds and 8 KiB of output. Revalidate immediately before launch.

Return origin, expected and detected versions, readiness and a redacted reason. Test a valid existing installation with zero downloads, a hidden PATH, a sibling with a shared name prefix, an indexed-source symlink, a swapped executable, incompatible Java and a hanging probe. No rejected candidate may create a sentinel file.

### P02-03 — Make tool policy authoritative across processes

Status: TODO | Owner: — | Evidence: —

Implement a shared policy service under src/services/rag/tools/. Store intent and a monotonic revision in the RAG catalog per profile and tool; keep machine installation receipts separate. Default new optional tools off. For upgrades, explicitly migrate known SCIP choices and preserve previously active compiler evidence where authorized; never infer new execution consent from an installed binary. Unknown IDs and unreadable policy deny optional contributions.

Define an effective decision per profile, source and tool: toolId, adapterId, enabled, revision, executionAllowed, evidenceAllowed, reason and selected toolchain fingerprint. Execution requires enabled intent, a supported verified closure, language applicability, trusted workspace, current source grant and effective confinement. Evidence requires enabled intent, authorized source scope, compatible producer identity and a live snapshot binding. Missing local binaries block new execution, not previously valid evidence. Revocation of source authorization suppresses that source's optional evidence.

Extend src/services/rag/schema/source.sql:115–128 so live_runs applies policy as well as manifest equality. Keep snapshot bindings on disable. Filter gap and stale counts separately in src/services/rag/freshness.service.ts:153–183 so disabled is not failed. Preserve unowned native evidence. Test with one shared database, two windows and a separate reader: after disable commits, the next query must show zero contributions from that producer without sync or restart.

### P02-04 — Add explicit controls and approvals to the RAG tab

Status: TODO | Owner: — | Evidence: —

Use src/webview/components/webview/rag-tab/rag-tab.html:61, src/webview/webview.html:757 and src/webview/components/rag-tab.js:82–103 as integration points. Follow the existing component assembly process. Add accessible rows showing purpose, origin, version, dependencies, disk estimate, enabled intent, effective state, last result and remediation. Distinguish disabled, missing, blocked, incompatible, installing, ready, running and failed. Offer Check, Enable or Disable, Install missing, Cancel, Retry and Review source permissions. Keep Disable available while running.

Extend src/handlers/rag-panel.handler.ts:40–58,137,184 with allowlisted messages carrying IDs, expected revision and operation ID only. Resolve paths, commands and releases in the host. Reject stale updates and refresh from authoritative state. Use escaped text, theme tokens, keyboard focus and live progress announcements. Rendering, polling and reopening must trigger neither installation nor permission prompts.

Before installation, show a host confirmation listing exact artifacts, versions, publishers, destinations, network origins, licenses, total bytes and reusable dependencies. Bind approval to that plan digest; changes require another confirmation. Denial performs no writes or requests. Keep the separate source warning in src/handlers/rag.handler.ts:246–280, including arbitrary Java build execution. Scope grants to canonical source, profile and approved tool capabilities; prompt again on expansion. Verify keyboard-only completion, cancellation and rejection of forged paths and unknown IDs.

### P02-05 — Provision a complete, offline-capable toolchain

Status: TODO | Owner: — | Evidence: —

Install on the extension host under ~/.file-exporter/tools/&lt;id&gt;/&lt;version&gt;/&lt;platform-arch&gt;/ using its actual home directory. Display that host and destination before approval. Reject unsafe home resolution, linked destination components, indexed-root overlap, insufficient space or permissions. Use private directories and exclusive creation. Serialize publishers per tuple across windows; a second requester waits and validates the published receipt.

Only an approved installer may fetch catalog artifacts. Send no repository content, paths, tokens or telemetry. Reject off-list redirects. Enforce transfer, expansion, file-count and timeout limits. Verify digest and required signatures before extraction; refuse absolute paths, traversal, duplicate normalized names, links and special files. Publish a complete verified tree and receipt by same-filesystem rename from a unique sibling into an absent destination. Never overwrite an existing release. Recheck every dependency before reporting ready.

For offline mode, accept a host-selected local bundle matching the same catalog and verification rules. Perform zero DNS or HTTP requests. Report every missing artifact together. Prefer sealed distributions with locked dependencies, not package-manager bootstrapping at analysis time:

- Java: supply a private JDK and Maven, private settings and local repository, offline mode and explicit JAVA_HOME. Never execute project wrappers. Require a separately pinned Gradle closure for Gradle projects or report unsupported.
- JavaScript: supply Node and matching npm, a private prefix and cache, locked packages and disabled lifecycle scripts. Launch the verified entry point with that Node, never global npm or npx.
- Python: when required, supply a private interpreter and locked offline wheels, disable user site packages and avoid system pip. Preserve the SCIP empty environment behavior at src/services/rag/t2/indexers.service.ts:30–35.

On a host with no language runtimes on PATH, demonstrate one approved installation and offline replay for each supported closure. Verify unchanged shell profiles, system package lists, user caches and workspace hashes.

### P02-06 — Confine analysis and handle cancellation

Status: TODO | Owner: — | Evidence: —

Thread the decision through AnalysisOptions and src/services/rag/t2/t2.service.ts:24–87. Check eligibility before staging, before spawn and under the publication transaction. Capture the source manifest before copying and reject changed inputs. Run each tool only on its own inventory-filtered staging copy. Exclude secrets, .env, links and reserved control paths. Never pass original source paths as arguments.

Replace inherited environment and implicit Node selection at src/services/rag/t2/indexers.service.ts:69–103 with absolute commands, fixed argument arrays, no shell and an allowlisted environment. Restrict PATH to approved runtime bins. Put writable home, caches and scratch space inside the copy. Require OS-enforced network denial and filesystem confinement for the whole process tree; staging and offline switches alone cannot contain arbitrary build code. If unavailable, block execution and retain native analysis.

Keep the ten-minute ceiling and 200 MiB SCIP limit. Validate output as a bounded regular file inside staging. Stop descendants on timeout, cancellation, disable or trust loss. Redact diagnostics and emitted data through src/services/rag/redaction.util.ts. Test attempted network access, out-of-copy writes, oversized output, child cancellation and a revoked grant during publication. Expect zero external connections, workspace changes or late publications.

### P02-07 — Prove recovery and safe rollback

Status: TODO | Owner: — | Evidence: —

Extend src/services/rag/t2/t2.spec.ts and staging.spec.ts; add resolver, installer, policy and panel tests. Simulate interruption before publication, corrupted archives, full disk, duplicate installs, stale locks and restart. Ignore partial trees, expose their locations for manual review and retry with a fresh unique sibling. Never recursively clean, uninstall, replace or prune anything under home. Only src/services/rag/t2/staging.service.ts:30–65 may remove its own real-path-checked, marked direct staging children.

Run npm run lint, npm test with PostgreSQL 19 and pgvector, and npm run package. Attach redacted results, supported-platform matrix and Phase 01 comparisons. Require identical native fixture results with all tools off, zero unapproved downloads and zero historical rows lost on toggles. Roll back by disabling affected producers and installation actions, retaining the policy read filter and receipts. Select a previously verified release only after renewed approval. Never downgrade to a reader that ignores disabled policy.

## 🤝 Phase 03 handoff and release gate

Pass the catalog, effective decision contract, policy fixtures and race tests forward. Every batch must bind source, snapshot, manifest, producer, adapter version, toolchain fingerprint and policy revision. Serialize publication against policy changes; reject stale jobs even after disable followed by re-enable. Recheck revision before returning in-flight results or serving caches. Apply eligibility before merging, traversal, ranking, pagination and counts across the panel, MCP and AI Chat.

Do not copy the replacement delete in src/services/rag/t2/t2.repository.ts:82–112 or rely on unbound retention under src/services/rag/schema/gc.sql:9. Phase 03 must preserve run-scoped provenance for definitions and links, separate history from active selection and protect retained history from garbage collection. Disable hides evidence immediately, without deleting it. Re-enable exposes only compatible, still-current evidence. Prove that disabling one of two producers supporting the same edge leaves the other visible, and that changing the manifest prevents stale resurrection.
