# 🏁 Phase 06 — Measure, challenge and release

Entry: [Phase 05](05-clients.md) parity fixtures available. Capture the old baseline before changing code in Phase 01. These are proposed release gates, not results. PostgreSQL is the product store; an isolated, disposable Neo4j comparison environment is optional and never part of the extension.

## ⚖️ Define what better means

Cypher is a query language, not a storage engine. Compare equivalent investigation outcomes and operating costs against a named Neo4j edition and version running reviewed Cypher queries. Do not compare a warm PostgreSQL microbenchmark to cold agent response time. Distinguish the benefit of richer evidence from the benefit of the database.

### P06-01 — Freeze fixtures, questions and truth

Status: TODO | Owner: — | Evidence: —

1. Extend dev-tools/rag with a local benchmark entrypoint following eval-retrieval.ts. Store synthetic fixture seeds, normalized graph checksums, labels, expected sites and paths, queries, budgets and environment manifest separately from measured results. Require two reviewers to resolve disputed expected edges before timing. Exclude unresolved questions from exact scoring and report their count separately.
2. Use three corpus shapes: the Phase 01 two-source fixture plus Phase 04 order flow; a seeded 10,000-node, 50,000-edge graph; and a 100,000-node, 500,000-edge graph. Include cycles, high fan-out, reused names, duplicate observations, missing consumers, two generations, conflicting providers and a disabled tool. Keep benchmark data synthetic or explicitly approved local data. Never upload repository content.
3. Lock a tuning set and a disjoint holdout with at least 20 seeds per question family. Include zero-result and deliberately truncated queries. Before the comparison record which families are primary: incoming references and reverse blast radius. Secondary: forward trace, affected tests, contract crossing, process parents, filtered retrieval and freshness after edit.

Pass: both readers see identical eligible node and relationship IDs, directions, provenance and selected generation. Retain an independent tiny fixture with hand-counted results. Reject the run if a checksum differs.

### P06-02 — Establish functional equivalence first

Status: TODO | Owner: — | Evidence: —

| Question | Equivalent operation on both engines | Oracle |
| --- | --- | --- |
| Who references this method? | Indexed target lookup; one incoming hop; group by call site, not producer | Two sites from one caller count twice; duplicate providers count once |
| What breaks at depth four? | Reverse expansion with same allowed kinds, shortest depth, weakest-link confidence and deterministic ties | Exact reachable IDs and witness paths on untruncated cases |
| How do A and B connect? | Directed bounded path; honor contracts and source scope | Every consecutive pair has live evidence; reverse-only route rejected |
| Which tests matter? | Impact traversal plus test relationships; isolate coverage-file I/O from database timing | Unknown coverage is not uncovered |
| Which process contains this step? | Inverse containment and call activity lookup with bounded recursion | Reused child has both parents, no repeated cycle |
| What changed after disable? | Replay identical policy and generation transitions | Disabled-only edges vanish, independent support remains, stale cursor rejected |

Implement parameterized reference queries against the frozen graph outside the shipping bundle. On Neo4j index canonical IDs and site IDs, constrain relationship types and expand frontiers with visited-node semantics matching PostgreSQL rather than enumerating every path. Inspect EXPLAIN and actual plans on both engines. Include serialization, pagination and evidence hydration for both or neither. Keep exact and approximate search benchmarks separate.

Pass: 100% exact oracle match on deterministic complete fixtures, zero unauthorized evidence, all incomplete answers labeled. For ambiguous real-world cases report precision, recall and unresolved rate separately. Do not credit a smaller answer as faster if it silently drops results.

### P06-03 — Run the paired comparison and make a decision

Status: TODO | Owner: — | Evidence: —

1. Freeze versions, index definitions, tuning, hardware, memory and thread ceilings. Use the same machine, no concurrent competing engine, local transport and same client runtime. Allow equivalent tuning time. Record load, index build and stabilization separately. Compare original PostgreSQL, proposed PostgreSQL with native data only, then identical fused data on both engines.
2. For each size and family run five warmups then 30 measured repetitions per seed, alternating engine order. Test one and four clients. Record first request after restart separately; do not call it cold disk unless verified. Record p50, p95, p99, errors, truncations, peak resident memory, disk including indexes, response bytes and update-to-visible latency after a 1% edit. Count timeouts as failures, never omit them.
3. Publish per-family paired p95 ratios, candidate divided by comparator, with a 95% interval resampling question seeds, not individual repeated calls. Archive raw sanitized measurements, command lines, seeds, commit and interpretation. Do not tune on holdout.
4. Proposed win criterion: exactness gate passes; for both primary families on both scaled corpora at both client counts, warm p95 ratio at most 0.80 with upper interval below 1.00; no secondary shared query family above 1.10, no increased timeout rate, and peak memory and disk each at most 1.25 times comparator. Compare complete results under equal limits. Report partial cases separately. If a condition fails, state the specific trade-off, not overall superiority.

An unavailable comparator is NOT MEASURED. It blocks the comparative claim, not an otherwise justified local release. If PostgreSQL loses, inspect the dominant plan, fan-out and hydration cost, change one variable and rerun on new holdout seeds. Do not add a second production database on speculation.

### P06-04 — Validate retrieval and agent usefulness

Status: TODO | Owner: — | Evidence: —

Run the repository evaluation against the Phase 01 saved baseline:

    node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text

Set EVAL_BASE to the saved file. Verify actual query count and matching labels. Report Recall@5, Recall@10, hit@10 and MRR separately from graph correctness. Compare lexical, hybrid, hybrid plus fused evidence, and optionally summaries on the same model version. Require no unresolved regression from Phase 01 and no loss of deterministic Chat picks.

For each client replay the same ten investigations with fixed expected evidence. Record tool calls, serialized bytes, median time to first grounded answer, incorrect citations, omitted uncertainty and a count of disk reads for RAG references. Zero unsupported citations and zero disk reads are required in deterministic output; grade generated prose separately. Only pilot structured semantic cards if answers remain grounded and median context bytes fall by at least 20% at equal task completion. Keep cards opt-in, derived from redacted evidence, versioned and clearly inferred. No ranking vote from generated text.

### P06-05 — Rehearse upgrade, rollback and operations

Status: TODO | Owner: — | Evidence: —

1. On disposable copies test fresh install, upgrade with existing sources and compiler bindings, failed migration halfway, two extension windows, an old stdio reader, offline startup, full disk, interrupted install, revoked consent during sync and missing model. Unsupported readers must refuse incompatible schema versions instead of bypassing policy.
2. Verify the operator can distinguish installed, enabled, active, stale, disabled and failed. Capture redacted diagnostics: producer version, reason code, generation, stage duration, counts and truncation. No raw code, paths outside scope, credentials, prompts or configuration values. Verify a disabled producer contributes zero observations after restart.
3. Run npm run lint, npm test and npm run package. Test the packaged extension on supported macOS and Linux hosts. Re-run Claude Code and Copilot smoke tests with the packaged entrypoint and real client versions. Record unsupported combinations. Do not substitute a mock for a signed-off client test.
4. Roll out in rings: maintainers on fixtures, opt-in pilot on approved repositories, then wider availability. Keep optional tools off for new installations. Name a release owner and rollback owner. Stop for any unauthorized evidence, failed recovery, silent truncation or new unbounded work. Disable optional capabilities in reverse order, preserve restrictive policy and read compatibility, use a verified backup only with explicit approval. Never instruct users to delete the data or tool directory.
5. Update README, CHANGELOG and the RAG threat model with supported versions, install paths, approval boundaries, troubleshooting, migration, measured limits and non-goals. Require sign-off from product, QA, database and security owners. Publish the comparison as scoped results or NOT MEASURED.

## 📋 Release record

Copy the following row for each tested environment. Record results in the repository's approved evidence location; link only sanitized artifacts.

| Build / platform | Fixture / versions | Correctness | Search delta | Graph ratio / interval | Client parity | Recovery | Decision / owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Pending | — | Not run | Not run | Not measured | Not run | Not run | Hold |

Return to the [manifest](../RAG-Manifest.md) and update the phase rollup. A release can be approved without a performance claim; a failed authorization or recovery gate cannot be waived by a faster query.
