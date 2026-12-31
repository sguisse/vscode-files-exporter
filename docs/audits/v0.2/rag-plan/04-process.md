# 🧭 Phase 04 — Reverse code into nested, reviewable BPMN

Entry: [Phase 03](03-fusion.md) exposes active evidence and bounded directed traversal. Output: a non-executable model, a process query and a local BPMN 2.0 XML export. No workflow engine, no executing imported models, no assumption that a program call graph is a business process.

## 🗺️ Separate the two reverse-engineering questions

1. How does Files Exporter itself orchestrate work? Maintain a versioned design example and test it against actual run transitions. It is a reference process, not a second implementation of sync.
2. How does an indexed system orchestrate work? Extract a partial process from entrypoints, control flow and contracts. Let a reviewer follow a process to a step, a nested orchestration, then another process, and follow evidence back to code. Also support the reverse lookup: which parent processes depend on a changed step?

Use the [OMG BPMN 2.0.2 specification](https://www.omg.org/spec/BPMN/2.0.2/) as the notation and interchange reference. Scope conformance to the tested subset below. A readable Mermaid drawing alone is not interchange evidence.

## 🛠️ Implementation cards

### P04-01 — Build the reference orchestration and oracle

Status: TODO | Owner: — | Evidence: —

Use src/handlers/rag.handler.ts:231,264, src/services/rag/rag-worker.ts:16 and src/services/rag/sync.service.ts:98–115,174–211 as the first golden example. Trace invoked helpers before finalizing each assertion. Record static definitions separately from actual instances: definition ID, invocation ID, parent invocation ID, attempt, source ID, start, terminal outcome and redacted reason. Do not persist raw arguments. Use existing progress events where sufficient.

| Participant / process | Ordered obligations | Explicit outcomes |
| --- | --- | --- |
| Host / request | User selects sync or analysis → validate source approval → for compiler work require trust and per-source consent → dispatch worker | Rejection ends here; no false context-delivered event |
| Worker / sync | Receive request → prepare analyzers and model lease → sequential multi-instance source subprocess → release owned models → report | Cancellation, fatal failure, completed with gaps, completed |
| Worker / source | Transactional inventory → per-file reuse or parse → publish working generation and GC → commit → optional compiler analysis → optional semantic indexing | Roll back pre-commit failure; after commit report enrichment gaps separately |
| Worker / analysis | Validate → stage → invoke allowed producer → normalize → bind if current → guarded cleanup | Missing, denied, timed out, superseded and partial are distinct |
| Worker / meaning | Embedding configured? If yes, optionally summarize parts then files, then embed; otherwise skip | No implied requirement to run Ollama |
| Reader / query | Receive independent request → select allowed generation → search or traverse → redact and frame → respond | No implicit write or wait for optional adapters |

Treat participants as pools, roles inside one participant as lanes. Use messages for dispatch and reply, sequence inside one process, and data associations for PostgreSQL. Do not make database writes a parallel gateway. Separate current and proposed behaviors in the fixture. Confirm two sources yield two source invocations; unchanged files do not eliminate the source-level optional steps. Simulate cancellation before and after commit and verify the persisted generation.

### P04-02 — Define the smallest recursive representation

Status: TODO | Owner: — | Evidence: —

Add plain types under src/interfaces/rag and a pure projection under src/services/rag/process. Reuse Phase 03 IDs, scope and evidence; no duplicate code store. Start with a computed view, persist only extraction facts not derivable from existing relationships. No new graph server.

| Record | Required fields and constraints |
| --- | --- |
| Model | formatVersion, extractorVersion, snapshotId, rootProcessIds, participants, definitions, unknowns, truncatedBy |
| Definition | processId, participantId, entrySymbolId, label, scopeId, evidenceIds, reviewState. One reusable definition per resolved root and scope |
| Occurrence | stepId, owningProcessId, parentStepId or null, kind, label, ordinal within proven block, symbolId if known, evidenceIds, basis, optional calledProcessId |
| Relation | relationId, fromStepId, toStepId, kind, conditionRef if safe, evidenceIds, confidence, basis. Distinguish sequence, message, containment, invocation and non-flow association |
| Gap | reason, enclosingStepId, relevant evidenceIds, optional candidate IDs and omitted count. Never include raw expressions or configuration values |

Use snapshotId as an opaque selection handle over sorted source IDs, working IDs, generations, manifests, active run IDs, policy revisions, ruleset and projection version. A working ID alone is mutable. Recompute eligibility on every use. Use stable definition identity from the canonical entrypoint and participant, occurrence identity from owner plus call-site anchor and role. Two calls to one function are two occurrences. Retain comparable logical IDs across unchanged revisions, not across ambiguous renames.

Containment forms a forest with exactly one parent per nested occurrence. An embedded subprocess owns its children; a reusable call activity points to a definition, never copies it. Invocation and control-flow edges may cycle. Reject cycles in containment, duplicate IDs, orphan endpoints and sequence edges crossing scope. Tag basis as observed, statically derived, inferred or reviewer-confirmed. A reviewer confirms an interpretation, not runtime coverage. Synthetic start/end/layout elements carry a synthetic marker and their enclosing evidence.

Pass: serialize and rehydrate three nested levels, a reused child and mutual recursion without recursive object references. Permuting provider arrival order changes neither IDs nor ordering.

### P04-03 — Capture control evidence before inferring order

Status: TODO | Owner: — | Evidence: —

1. Start with TypeScript only. In src/services/rag/analyzers/analyzer.service.ts:61–80 reuse the parsed tree before disposal. Inspect web-ts.analyzer.ts:44–85 and facts.util.ts:39–42 for HTTP and event anchors. Do not infer order from the existing unordered link set. Java and Python initially expose supported relationships with explicit missing-control-flow gaps.
2. Record per-function block path, statement ordinal, byte range, branch arm, terminal return/throw, loop body, call occurrence and whether completion is awaited. Do not enter nested callback bodies as ordinary next statements. Store normalized kinds and anchors only. Introduce a versioned unit-scoped control-fact table with unit lifecycle and indexes by owning symbol and position if Phase 03 cannot represent these facts. Bump ANALYZER_VERSION and test reindex and GC.
3. Select a user-specified entry or a known route, event handler or command registration resolved to a body. Offer candidates for ambiguous keys. Never use centrality alone to label an orchestrator. Keep TESTS, imports, config reads and table references as evidence or data associations, not execution steps.
4. Resolve call sites using Phase 03 active evidence. Retain unresolved dispatch, reflection, missing await, competing targets and unknown side effects as gaps. Exact matching of a topic is not proof of causality or consumption order. Model participants from confirmed service boundaries, not one pool per file. Never generate branch predicates from untrusted prose or an LLM.

Pass: tests in analyzers/facts.spec.ts and a focused process spec distinguish two calls on one line, nested closures, early return, fire-and-forget, parse errors and an unsupported language. Each claimed flow has source-relative line evidence. Rollback: return dependency-only results with an unsupported reason.

### P04-04 — Assemble bounded subprocesses and reverse indexes

Status: TODO | Owner: — | Evidence: —

Build a deterministic work queue of definition, block, occurrence path and depth. Traverse active evidence in a single consistent read. Use a path-local ancestor set to emit cycle references and a separate memo of expanded definitions to avoid duplicate work. Do not use one global visited set to discard a second caller. Apply these rules:

| Evidence | Represent | Never infer |
| --- | --- | --- |
| Two proven sequential statements in one reachable block | Sequence flow between occurrences | Completion of unawaited work |
| Resolved if/else | Exclusive split, labeled arms, merge only where reachable arms reconverge | Join after a return or throw |
| Proven fork and wait for all successful branches | Parallel split and matching join on proven success path; disclose failure semantics | AND join over optional work or races |
| Loop or recursion | Back edge with exit if known, or collapsed call with cycle marker | Infinite expansion or guessed iteration count |
| Reusable local orchestration | Call activity pointing to a process definition | Cross-pool sequence or nested callee pasted twice |
| Resolved HTTP or event exchange across services | Message between participants, with response only if evidenced | A synchronous return for every event |
| Explicit error handler or timeout | Boundary event only when attachment and interrupt behavior are known | Invented compensation, retries or timers |

Maintain reverse associations from evidence and symbols to occurrences, then through containment and incoming calls to candidate root processes. Bound expansion in both directions. Report direct and transitive impact separately. Do not turn inferred process edges back into independent evidence for the original graph.

Golden fixture: Order route calls validate, then if accepted invokes fulfillment, otherwise returns rejection. Fulfillment embeds a reservation block invoking shared pricing twice and publishes OrderPlaced. A different participant consumes it. Pricing includes a recursive helper. Expect two pricing citations, one shared definition, one recursion marker, no rejection-to-fulfillment path, a message not a sequence to the consumer, and a reverse path from pricing to Order. Remove the consumer approval and verify no identifiers from it remain.

### P04-05 — Serve shallow views and support review

Status: TODO | Owner: — | Evidence: —

Implement the core behind rag_get_process, not an MCP dependency. Input processId, optional snapshotId, depth and cursor. Root depth zero; default one, maximum six per request, 20 records per page, maximum 200 expanded occurrences and five seconds per request, 32 KiB including transport framing. Use the stricter limit if the caller requests less. Lookups first validate current source scope. Bind cursors to selection, root, depth, order and version; reject drift rather than stitching generations. Permit drilling into a child as a fresh root to handle deeper hierarchies.

Return a compact root, children, relations, evidence IDs, cycle targets, unknowns, snapshotId, nextCursor when resumable and explicit truncation reason. Page only whole records. Distinguish references to unexpanded children from broken IDs. Test a 21-step workflow, deep recursion, byte overflow, cancellation, provider disable between pages and a generation change with unchanged working ID.

In the RAG tab offer breadcrumb navigation, caller list, expandable tree, evidence jump and local export preview. Start with a semantic keyboard-operated list, not a graph library. Show unsupported or inferred branches visibly. If review decisions are saved, use a host-only explicit action, scoped by snapshot and evidence digest; invalidate changed decisions. MCP remains read-only. No review action changes raw facts.

### P04-06 — Export interoperable XML and verify the result

Status: TODO | Owner: — | Evidence: —

1. Map to BPMN definitions with targetNamespace, collaboration, participants referencing non-executable processes, scoped flow elements, message flows and BPMN DI. Generate XML-safe stable IDs with distinct prefixes. Use a reviewed serializer with proper escaping. Include evidence handles via documentation, never absolute paths, code, secrets, executable scripts or external references.
2. Emit embedded subProcess with its own start/end and scoped sequence flows; keep parent edges on its boundary. Map reusable local definitions via callActivity and calledElement. Lay out pools, nested bounds, shapes and edge waypoints deterministically. Represent missing behavior using annotations, not fabricated transitions. If the graph is incomplete, label it partial; withhold a complete export when endpoints or called definitions are missing. Never export only the first UI page as a full model.
3. Validate offline against pinned OMG BPMN, BPMNDI, DC and DI schemas plus semantic checks for scope, endpoints, call references, event attachment and diagram coverage. Disable external entity and network resolution. Reopen in an independent offline modeler; compare the normalized node, containment, call and flow sets after round-trip, ignoring coordinates and generated IDs. No general user XML import is required.
4. Export only after a host save dialog, recheck policy and generation, refuse silent overwrite, and keep cancellation side-effect free. Test reserved XML characters, Unicode, duplicate labels, malicious text, missing targets and a changed snapshot. Require zero dangling references and zero invented sequence edges on the golden fixtures.

## ✅ Exit and rollback

Run focused analyzer, process, projection and export tests with the repository Node test runner, then npm run lint and npm run package. Record modeler version, schema versions, fixture IDs, round-trip diff and reviewer sign-off. Hand [Phase 05](05-clients.md) a valid process handle, a stale handle and an incomplete example. Disable the projection and export together on failure; retain source facts and normal impact queries. A diagram is never an executable workflow or proof of business completeness.
