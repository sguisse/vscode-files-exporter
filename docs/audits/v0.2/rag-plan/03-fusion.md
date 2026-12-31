# 🔗 P03 — Fuse evidence in the workspace PostgreSQL database

## 🎯 Scope and prerequisites

Address F-01 and the run-validity part of F-06 in docs/audits/v0.2/RAG-Audit.md:143–148,158–189,213. Start after P02 provides individually opt-in, isolated tools, per-source permissions, revocation notifications and bounded outputs. P03 consumes those outputs. It neither launches tools during a query nor grants execution permission by importing data.

Keep the existing PostgreSQL 19 database per workspace, shared rag_catalog and one source schema per approved root. See src/services/rag/sync.service.ts:61–74,155–171 and schema/catalog.sql:1–41. No second database, graph server, adapter-owned query index or direct joins across workspaces. Unless otherwise qualified, paths below are relative to src/services/rag/. Proposed files and acceptance tests are future work.

The acceptance case is concrete: two tools observe the same call, a third disagrees, and the user disables one. A references query must explain the remaining observations immediately, without a sync, duplicate callers or loss of historical evidence. With every optional tool off, native indexing and impact must still work.

## 🧱 Establish the evidence model

### P03-01 — Define the normalized batch and trust boundary

Status: TODO | Owner: — | Evidence: —

Replace the compiler-specific persistence boundary, not the compiler parser. The current contract names three analyzers in src/interfaces/rag/rag.interface.ts:57–67; t2/t2.repository.ts:52–96 accepts SCIP documents and binds them to syntax symbols. Introduce a versioned ExternalFactBatch in that interface and adapters/normalize.ts. Map SCIP through it first. P02 supplies the registered tool identity, binary and adapter versions, source, scope, input digest, policy revision and attempt ID. Never take these from the report.

Accept definitions, occurrences and typed relationships with source-relative path, range, language, endpoint anchors or contract keys, extraction method and optional confidence. Separate community membership and rationale annotations from executable relationships. Require an explicit complete, partial or failed outcome per scope. Reject unknown versions, invalid counts, out-of-inventory paths, oversized fields and impossible ranges before publication. Map only allowlisted kinds and roles from schema/catalog.sql:43–58.

Apply redaction.util.ts before storing or returning text, including diagnostics, keys and annotations. Keep configuration names only; never ingest environment files, raw reports, command lines or tool logs. If masking destroys identity, report an unresolved observation rather than joining placeholders. Test malformed and secret-bearing batches in adapters/normalize.spec.ts and rag-security.spec.ts. Rollback: disable the importer; leave native writers intact.

### P03-02 — Resolve identities without collapsing ambiguous symbols

Status: TODO | Owner: — | Evidence: —

Reuse unit and symbol identities from schema/source.sql:10–42. Resolve only within the captured source and snapshot. Normalize separators without case folding; convert declared coordinate encodings to native one-based lines and zero-based name columns against the staged text. Require a unique path, unit digest, name anchor and compatible kind; use qualified signature to distinguish overloads. Reject guessed offsets. A file-level observation stays file-level. Preserve unmatched and ambiguous endpoints with reason codes, not invented CALLS.

Map tool-local IDs through run-scoped aliases to canonical endpoints. Keep private compiler keys source-qualified as in t2/t2.repository.ts:61–79. Permit cross-source joins only through supported shared namespaces, such as published packages or explicit HTTP and event contracts. Respect the source and module prefixes on tables and configuration, and distinguish wildcard from service-specific routes in analyzers/facts.util.ts:30–53. Never join on a bare method name.

Test Unicode columns, overloaded Java methods, repeated names across roots, renamed files and a shared package import in adapters/identity.spec.ts. Verify shuffled input gives identical matches. Rollback: quarantine unmatched aliases and return native results only for those endpoints.

### P03-03 — Migrate without rewriting the native index

Status: TODO | Owner: — | Evidence: —

Today defs lacks run ownership, links uniqueness omits line, and snapshot_active_runs permits only one run per analyzer and snapshot (schema/source.sql:73–128). Add source-local run metadata keyed to analysis_runs, run_inputs with unit references, scoped snapshot bindings, run-owned definitions, external-only anchors and occurrence evidence. Store the canonical endpoint pair or unresolved key, kind, role, site range, method, confidence, status and provenance reference. Use foreign keys for local ownership; resolve shared keys at read time rather than persisting foreign schema pointers.

Make replay idempotent with a unique attempt identity and a null-safe uniqueness constraint on run, endpoints, kind, role and site. Index both endpoint directions, definition and consumption keys, run ownership and binding lookup by snapshot, scope and tool. Expose native facts through a compatible projection, not a second copy of chunks, embeddings or symbols. Native deduplication in analyzers/symbol.util.ts:87–89 already loses repeated sites. Preserve occurrences before that step for new indexing, bump ANALYZER_VERSION in analyzers/analyzer.service.ts:12 and mark old sites incomplete until reindexed.

Run numbered, checksummed migrations under the source lock in sync.service.ts:155–171 using schema/catalog.sql:12–23. Update fresh-install DDL too. Record each version only on commit; refuse checksum drift and unsupported newer versions. Retain legacy compiler runs as history. Exclude unowned legacy t2: definitions and legacy run links from current projections until a consented rebuild; never infer ownership. Test fresh creation, populated upgrade, interrupted retry and mixed source versions in rag-epic1.spec.ts. Rollback: stop new publication and use a native-only compatibility projection; keep additive tables.

## 🔄 Publish and reconcile observations

### P03-04 — Bind only to verified inputs and retain history safely

Status: TODO | Owner: — | Evidence: —

Sync publishes a mutable working generation before analysis (sync.service.ts:106–112,214–232). Staging and recording are separate in t2/t2.service.ts:34–59. Binding currently selects a working snapshot after extraction and deletes every previous run for the analyzer (t2/t2.repository.ts:88–102). Replace that sequence with:

1. Capture source, worktree, snapshot ID, generation, manifest, policy revision, attempt sequence and ordered input units before staging. Verify staged hashes against content_sha, not size and timestamp. Include configuration, dependency closure and tool settings in the scope digest.
2. Extract outside the database transaction. Under the same source advisory lock as sync, recheck the captured generation, membership, digest, permission and latest attempt. Reject late or mismatched results with a retryable coverage gap. Insert observations and swap only the matching snapshot, tool and scope binding atomically. A complete empty result clears that scope; a failed or partial result cannot replace complete evidence.
3. During sync, carry forward only bindings whose full input set still matches, including additions and removals. Use module validity only where dependency closure is known; otherwise require the whole manifest. Check both endpoints against selected snapshot units. Never mutate commit bindings or assume sync already creates commit snapshots.

Extend schema/gc.sql:1–9. Preserve working bindings and the five retained commits per branch. Pin superseded, invalidated and disabled runs with their inputs under a documented history window, initially 30 days. Expire unpinned bindings and runs before orphan units and chunks; protect retained input units with restrictive foreign keys. Disabling is not deletion. Test concurrent sync, out-of-order completion, independent modules, shared configuration changes and expiry in t2/t2.spec.ts. Rollback: require whole-manifest validity and suspend evidence pruning.

### P03-05 — Filter live evidence before ranking or conflict resolution

Status: TODO | Owner: — | Evidence: —

Build a shared live projection in schema/source.sql and adapters/evidence.repository.ts. Join scoped bindings to P02’s current per-source enablement and consent state in rag_catalog. Missing or incompatible policy means disabled. Check snapshot validity for definitions, links, anchors and annotations alike. Native facts require current unit membership, not an optional tool. Keep historical inspection separate from current queries.

On revocation, commit the policy change immediately, invalidate caches by policy revision and cancel or discard in-flight responses whose revision changed before delivery. Re-enabling requires compatible inputs and renewed authorization, never automatic promotion of expired runs. Apply the projection to centrality, suggestions, architecture checks and freshness too: query.repository.ts:112, suggest.service.ts:11–59, rules/arch-rules.repository.ts:51–92 and freshness.service.ts:109–111,159–182. Historical runs must not count as current gaps or votes.

Group equivalent directed relationships once, retaining distinct sites and supporting observations. Cap confidence by verified method: explicit contract 5, compiler or observed runtime 4, hybrid resolution 3, syntax 2, heuristic 1, model suggestion 0. Preserve lower native scores. Never sum votes. For mutually exclusive targets at one site, prefer the strongest supported resolution, expose alternatives and mark equal-strength disagreement ambiguous. Exclude unresolved ties and model-only claims from automatic traversal. Legitimate dispatch alternatives remain distinct.

Test disabling the strongest contributor during a query, fallback to weaker evidence, equal-score disagreement and all-off parity in adapters/evidence.spec.ts. Rollback: force native-only reads across every consumer.

## 🧭 Deliver bounded graph reads

### P03-06 — Return incoming and outgoing references

Status: TODO | Owner: — | Evidence: —

Add impact/references.service.ts over the shared projection. Accept a symbol, source-qualified file or typed key, direction, allowed sources, kind filter, minimum confidence and page size. Outgoing follows consumer to definition or provider; incoming reverses that relation. For a key seed, label consumers and providers separately. Preserve original edge orientation even on reverse reads. Return definition and use locations, source IDs, content hashes, relation, confidence, conflict status, tool versions, run IDs and coverage gaps.

Move source selection, seed lookup, expansion and hydration onto the same read-only repeatable-read client. Currently impact/impact.service.ts:57–104,112–142 surrounds traversal with separate pool calls. Select exactly one snapshot per source and worktree, never arbitrary historical membership. Validate catalog schema identifiers as in impact/impact.ts:46–54 and bind values. Default to 50 sites, cap at 200, limit evidence per site and expose omitted counts. Order by source, path, range and stable ID; reject cursors after generation or policy changes.

Test two calls on one line, cross-source HTTP lookup in both directions, stale cursors and concurrent sync. Inspect PostgreSQL plans for selective endpoint lookups. Rollback: withdraw the new read method without changing stored facts.

### P03-07 — Extend blast radius without losing existing semantics

Status: TODO | Owner: — | Evidence: —

Extend impact/impact.ts:55–124,149–169 with explicit dependents and dependencies modes. Keep dependents as default, including existing first-hop key behavior, provider propagation and TESTS. Expand one bounded frontier per step using P03-06’s directed relation, not a page of displayed references. Deduplicate visited nodes by source and canonical ID. Prefer shortest depth, then highest minimum confidence across the complete path, then stable parent and edge IDs. Keep predecessor evidence and distinguish dependency direction from event flow.

Preserve depth 8 maximum 20, nodes 100 maximum 500 and five seconds total (impact/impact.service.ts:6,107–128). Bound seeds, fan-out and returned evidence separately. Reset statement timeout to the remaining deadline before each query in impact/impact.repository.ts:12–24. Report depth, nodes, time or fan-out truncation explicitly; never interpret partial absence as proof. Preserve tracePath and affected-test behavior.

Extend impact/rag-epic0.spec.ts with cycles, diamonds, a high-degree hub, competing path scores, cancellation and reversed cross-source walks. Rollback: retain dependents-only BFS over filtered native facts.

## 🧪 Pilot and handoff

### P03-08 — Prove interoperability and release the read contract

Status: TODO | Owner: — | Evidence: —

Compare native TypeScript, SCIP and a pinned Graphify code-only export through P02 on the same fixture. Verify actual format and offline behavior before enabling the adapter. Add a codebase-memory fixture for Go only if its pinned exporter provides verifiable anchors. Inventory currently drops unknown extensions before staging and the analyzer returns null without a grammar (inventory.service.ts:9–16,36–65; analyzers/analyzer.service.ts:79–85). For opted-in extensions only, admit safe inventory entries with hashed skipped units and run-owned anchors, not fabricated syntax symbols. Preserve ignore, size, sensitive-name, binary and staging checks. Unsupported formats or missing anchors yield explicit gaps, never guessed relationships.

Run focused PostgreSQL 19 tests, npm run lint and npm run package. Record tool versions, fixture hashes, expected versus resolved sites, conflicts, duplicate counts, latency, storage growth and all-off parity. Require zero stale or disabled evidence and deterministic replay. Rollback: switch off each pilot independently, keeping history.

P03-01 through P03-03 define ingestion and migration; P03-04 and P03-05 govern eligibility; P03-06 and P03-07 supply bounded reads. Deliver their typed results and golden fixtures to P04 for recursive process reconstruction, including branch alternatives, cycles and stopping reasons. Give P05 the same redacted references, provenance, freshness and limits for Chat and MCP. Neither consumer should query raw runs or invoke adapters to fill gaps.
