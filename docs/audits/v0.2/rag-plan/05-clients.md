# 🔎 P05 — One evidence query surface for people and agents

## 🧭 Scope and prerequisites

Implement after P03 supplies fused, active evidence in the existing per-workspace PostgreSQL database and P04 supplies recursive, inferred processes. Use the same read functions from Files Exporter AI Chat +RAG, the RAG tab and one stdio server for Claude Code and GitHub Copilot in VS Code. Neither extension view needs to spawn MCP. A query must not run an adapter, launch an indexed project, execute a process step, start tests or trigger indexing.

RAG-Audit.md:61–73 describes three existing paths; lines 118–120 and 190–197 explain why registering every provider separately wastes context and bypasses common controls. Address freshness visibility from F-08, not scheduling. P01 owns local retriever embedding propagation. Do not add another database, reranker, provider-specific tools, graph renderer or speculative architecture and summary endpoints. All changes and acceptance checks below are planned, not shipped.

## 🧩 Implementation sequence

### P05-01 — Define the shared reader and compatibility contract

Status: TODO | Owner: — | Evidence: —

Start at src/services/rag/query.repository.ts:41–69,124–141,233–238 and src/handlers/rag.handler.ts:110–140. Add typed requests and results under src/interfaces/rag and a thin query service under src/services/rag, without VS Code imports. Accept the existing reader pool and trusted profile options, not a connection string, repository root, executable or endpoint from a caller. Keep host and stdio responsible for opening and releasing their own readers.

Normalize source, module, language, kind and limit filters once. Resolve identifiers against this workspace and P03's active evidence before ranking, counting, traversing or expanding. Disabled tools contribute neither rows nor scores, counts, cached explanations or process steps. Never substitute an identically named symbol from another source. Use P04's snapshot binding across source boundaries; reject changed generations rather than mixing old edges with new snippets.

Keep existing payload keys and add optional snapshotId, evidenceIds, confidence, provenance, unknowns and continuation metadata where applicable. Preserve sourceId, symbolId, relative path, line range, citation, stale, indexState and redactionRulesetSha. Keep the distinction between an empty result, unavailable capability, invalid selection, incomplete traversal and unavailable index. Older clients need no new required arguments.

**Tests:** Compare normalized results for two sources with duplicate names, one disabled contributor and one expired run. Assert equivalent ordering and evidence IDs for identical filters, including lexical fallback. **Rollback:** Restore existing reader calls and hide new operations together; retain P03 active filtering and P04 data.

### P05-02 — Make each investigative question explicit

Status: TODO | Owner: — | Evidence: —

Use src/services/rag/schema/source.sql:73–99, src/services/rag/impact/impact.service.ts:112–160 and src/services/rag/impact/tests.service.ts:14–30 as baselines. Route these operations through P03's fused relations rather than rebuilding a second graph from raw links:

| Question | Contract and interpretation |
| --- | --- |
| Where is this used? | Add rag_find_references with sourceId and symbolId, optional cursor and snapshotId. Return direct incoming occurrences, relation kind, caller, location and supporting evidence IDs. Preserve distinct call sites; mark missing occurrence lines unknown instead of inventing them. |
| What might break? | Keep rag_blast_radius for symbolId, sourceId plus path, or contract key. Show reverse dependents, depth, viaKey, viaSymbolId, weakest path confidence and truncatedBy. |
| Which tests matter? | Keep rag_affected_tests. Separate reachable test candidates from code coverage reported by existing artifacts. Missing coverage is unknown, not zero or a passing result. |
| How are these connected? | Keep rag_trace_call_path with fromSymbolId and toSymbolId. Return an ordered shortest dependency chain with evidence per hop. An empty truncated search cannot establish disconnection. |
| What process includes this? | Include compact processId and snapshotId handles on matching search results. Expose P04's rag_get_process with processId, depth, cursor and snapshotId. Label every view inferred; show children, branch alternatives, cycles, unknowns and evidence IDs without claiming runtime order. |
| Can I trust this result? | Keep rag_check_freshness with optional sources. Show drift, sync state and analysis gaps separately from confidence. |

**Tests:** Use a cross-source contract, repeated calls, a cycle, an unrelated test and a missing report. Verify direction, shortest path, deduplication and stable process paging; changing snapshots must require a new search. **Rollback:** Withdraw new registrations and detail controls; preserve existing impact, trace and test signatures.

### P05-03 — Enforce disclosure, budgets and freshness

Status: TODO | Owner: — | Evidence: —

Start with a compact ranked list: identity, location, short reason, evidence count, freshness and available actions. Request one relation page or shallow process only on selection. Fetch a redacted snippet only for an explicitly requested symbol. Never inline whole subtrees, provider dumps or every supporting file. Return a next cursor only for resumable work; bind it to operation, filters, selection and snapshot. Reject malformed or expired cursors without silently restarting.

Preserve search default 10 and maximum 50, panel limit 20, impact defaults 8 hops and 100 nodes, hard ceilings 20 hops and 500 nodes, and five-second traversal budget. For new pages propose 20 items, depth one initially, never exceeding P04's stricter limits. Cap new serialized detail responses at 32 KiB including framing. Stop at whole records, reserve room for warnings and continuation, and distinguish byte limits from graph truncation. Cancel superseded work and release readers on timeout. Never retry by widening scope.

src/mcp/respond.util.ts:14–46 currently reads indexState after production; distinguish that observation from the snapshot used for results. Reuse src/services/rag/freshness.service.ts:37–40,147–168 for authorized freshness checks. Flag drift, unavailable checks and redaction-version mismatch visibly. Require explicit refresh after sync. Redact all returned strings, including external labels and errors, through src/services/rag/redaction.util.ts:45–68. Quarantine repository data at model boundaries, not as instructions. Never return stack traces or profile contents.

**Tests:** Exercise multibyte text, oversized first records, timeout, concurrent sync, deleted files and hostile labels. Verify valid framing and no stale continuation. **Rollback:** Disable new detail pages, not redaction, quarantine or limits.

### P05-04 — Carry selected evidence through AI Chat +RAG

Status: TODO | Owner: — | Evidence: —

Follow src/handlers/ai-chat.handler.ts:1505–1547,3048–3082, src/interfaces/ai-chat.interface.ts:204–224 and src/webview/components/ai-chat-tab/ai-chat-state.js:330–403. Preserve deterministic suggestions and P01's additive local choices. Offer a preview with reasons, stale indicators, removable selections and estimated context size. Let users attach selected references, test candidates, trace hops or a process branch as compact evidence, not all reachable files. Keep the rag-mcp source discriminator even for in-process retrieval.

Persist only selection metadata, never snippet bodies or provider output. At send time resolve IDs again against the active workspace and snapshot. Accept legacy path-only references only when uniquely mapped to indexed rows. Skip unavailable, disabled or superseded evidence with a visible reason. Never convert a failed lookup into a disk attachment, clipboard entry or upload. Use indexed text only; freshness checks must not supply prompt content.

Extend src/services/rag/context.service.ts:7–39 to charge headings, citations, truncation markers and quarantine framing against 20,000 characters per file and 60,000 total. Prefer selected excerpts over whole-file context; preserve existing file mode for explicit file selections. Display omissions before submission.

**Tests:** Restore an old conversation, disable a source after selection, exhaust the budget and simulate database failure. Spy on raw attachment readers and uploads; expect no calls for rag-mcp. **Rollback:** Hide evidence selection and retain the redacted legacy file path, never raw fallback.

### P05-05 — Add on-demand RAG tab details

Status: TODO | Owner: — | Evidence: —

Extend src/handlers/rag-panel.handler.ts:151–195 through the existing dispatch in src/webview/webview.panel.ts:359–360. In src/webview/components/rag-tab.js:495–496,578–645 replace eager snippet and impact requests on selection with accessible detail actions for References, Dependents, Tests, Trace, Process and Source. Keep filters and result sorting; count-only requests must not fetch snippets. Allow choosing the second trace endpoint from search. Show source freshness before expansion and label partial counts as lower bounds.

Bind replies and failures to requestId, selected identity and snapshot. Discard late responses after reset, sort, source change or a newer selection. Expand one branch or page at a time. Provide keyboard navigation, visible loading and retry states, and an explicit Add selected to +RAG action using P05-04. Render repository strings as text under the existing CSP. Keep opening a validated location separate from attaching context and from administrative actions.

**Tests:** Simulate reversed responses, reset during pagination, inaccessible evidence and markup in labels. Verify no eager source disclosure, accidental sync or duplicate attachment. **Rollback:** Restore the existing two detail views and unregister new messages.

### P05-06 — Publish one read-only stdio contract

Status: TODO | Owner: — | Evidence: —

Reuse src/mcp/rag-mcp-stdio.ts:6–9, src/mcp/rag-tools.service.ts:12–64 and src/mcp/rag-impact-tools.service.ts:15–39. Keep all eight default reads including rag_query_arch_rules. Add only references and process when supported. Validate inputs with the existing schemas, describe direction and partial answers briefly, and preserve quarantined text responses for older clients. Keep stdout protocol-only. No query may enable rag_trigger_sync; retain the existing separate profile opt-in, off in both examples.

After packaging, run RAG: Sync then RAG: Copy MCP Server Configuration. Substitute the two actual absolute paths copied for this workspace in both examples. Keep profiles local; never paste database passwords. src/handlers/rag.handler.ts:188–219,430–462,511–520 generates the profile, previews Claude configuration and supplies the native VS Code provider.

**Claude Code — project .mcp.json**, merge after reviewing the proposed diff:

    {
      "mcpServers": {
        "files-exporter-rag": {
          "command": "node",
          "args": ["/absolute/extension/dist/rag-mcp-stdio.js", "/absolute/globalStorage/rag/workspace.json"]
        }
      }
    }

**GitHub Copilot — VS Code .vscode/mcp.json**, manual fallback only if the Files Exporter RAG provider is unavailable:

    {
      "servers": {
        "files-exporter-rag": {
          "type": "stdio",
          "command": "node",
          "args": ["/absolute/extension/dist/rag-mcp-stdio.js", "/absolute/globalStorage/rag/workspace.json"]
        }
      }
    }

**Tests:** Extend src/services/rag/rag-epic1.spec.ts:156–198 for legacy and expanded tool inventories, read-only SQL rejection, missing profiles and sanitized failures. **Rollback:** Revert new registrations, remove only the manually added entry and restart the client. Never delete index data.

## 🧪 Acceptance and handoff

### P05-07 — Prove parity in all four clients

Status: TODO | Owner: — | Evidence: —

Run npm run lint, npm run package and npm test with PostgreSQL 19 and pgvector. Use the same indexed fixture and profile throughout. In Claude Code inspect /mcp and approve only the intended server. In VS Code use MCP: List Servers, start the single provider and check Copilot's tool picker. Verify actual tool calls, not just prose. Confirm no write tool appears.

In each agent list sources, check freshness, search formatPrice and request a cited snippet. Use known connected fixture IDs for references, blast radius, tests and directed trace. Choose a P04 fixture with a process handle, request depth one and continue with the returned cursor and unchanged snapshotId. Repeat through RAG tab details and +RAG preview. Compare evidence IDs, citations, unknowns and truncation rather than nonce values or generated prose. Change a fixture file, observe drift, manually sync and verify old continuation rejection.

**Release evidence:** Record build, client versions, enabled capabilities, sanitized request shapes, response sizes, timings and parity failures. **Rollback:** Block rollout on disclosure, cross-workspace leakage or mismatched evidence. Hand off P05-01–03 contracts and limits, P05-04–05 interaction checks and P05-06–07 configuration and smoke results to release validation.
