# RAG plan — remaining tasks

- **Plan:** [rag-integration-master-plan-v5.1.md](./rag-integration-master-plan-v5.1.md)
- **Date:** 2026-12-30
- **Basis:** the plan's sections compared with the code at commit `1562824`, plus the uncommitted summary experiment in the working tree.

**Status:** 🟡 in progress · ⬜ not started · ✅ done · ⛔ waiting on the owner · 💤 parked · ➖ not needed

**Priority:** **P1** closes an exit gate or protects the work · **P2** a plan item a user would notice · **P3** minor gap or plan alignment · **P4** parked

**Owner:** *You* needs a person or a decision · *Agent* can be delegated.

## 1. Retrieval quality (Epic 6 summaries)

Summaries are optional and off by default.

| ID | Task | Status | Priority | Owner | Done when | Comment |
| :-- | :--- | :---: | :---: | :---: | :--- | :--- |
| S1 | Rerun the summary evaluation (about 50 min) with the **lid open and power connected**. The first run is void: the Mac slept and requests were aborted. Commands are below this table. | ✅ | P1 | You + Agent | Both runs finish with no `embeddingError` | Owner decision: run on the test project (U4), not this repository. Both runs finished with no `embeddingError`. Lid closed, on power with external displays. |
| S2 | Keep or drop summaries. Keep only if hybrid search gains MRR or recall@10 with a 95 % interval above zero, and no metric gets significantly worse. | ✅ | P1 | Agent | Result recorded in the plan | Owner decision (2026-12-30): keep, as an option. The gain measured on U4 was not significant. |
| S3 | **If kept:** add the `summaryModel` setting; let one failed summary skip that chunk instead of the whole source's embeddings; add a spec; update README and threat model. | ✅ | P2 | Agent | `npm test` and lint pass | Also a **Summaries** checkbox next to **Sync**, off by default. |
| S4 | **If dropped:** remove `summary.service.ts`, the `chunk_summaries` table, `summaryModel` and the harness argument. Keep the harness's resume and half-built-index checks. | ➖ | P2 | Agent | No summary code left | Not needed: summaries are kept. |
| S5 | Unload the embedding (and summary) model after a sync if the sync loaded it (plan §7). Today Ollama expires it after 5 minutes. | ✅ | P3 | Agent | Spec shows unload only for owned models | |

Result on the test project (2026-12-30, `nomic-embed-text`, summaries by `qwen2.5-coder:7b`):

| Hybrid search | recall@10 | MRR |
| :--- | ---: | ---: |
| Without summaries | 0.896 | 0.601 |
| With summaries | 0.958 | 0.610 |
| Gain, 95 % interval | +0.063 [+0.000, +0.167] | +0.009 [−0.053, +0.069] |

Neither interval is above zero, so the S2 bar is not met here. Embeddings themselves do help: hybrid minus lexical is +0.163 MRR [+0.062, +0.268].

On this repository instead:

```bash
EVAL_SAVE=/tmp/plain.json node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text
EVAL_BASE=/tmp/plain.json caffeinate -i node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text qwen2.5-coder:7b
```

Ollama must be running (`ollama serve`). `caffeinate` does not prevent sleep when the lid closes.

## 2. Validation in a real VS Code window (Epic 5 exit gate)

So far the UI was only tested in a browser with a stand-in for the VS Code API. Version 3.3.1 is installed for these checks.

| ID | Task | Status | Priority | Owner | Done when |
| :-- | :--- | :---: | :---: | :---: | :--- |
| V1 | RAG tab: Initialize, Start, Stop, Restart, Test connection, Sync, Stop sync (also after reopening VS Code), add, rebuild and remove a source, search, Open file, dependents, Drop database, DBeaver login, Summaries, Compiler analysis (consent dialog). | ⛔ | P1 | You | Every action works with no error |
| V2 | **Data folder…** picker: choose a folder; check it is refused while the instance runs. Never exercised. | ⛔ | P1 | You | Both behaviours seen |
| V3 | External source approval dialog: accept and cancel. Never exercised. | ⛔ | P1 | You | Cancel indexes nothing |
| V4 | Agent mode lists the `rag_*` MCP tools and they answer (`registerMcpServerDefinitionProvider` is still unverified). | ⛔ | P1 | You | `rag_search` answers in chat |
| V5 | AI Chat **+ RAG**: attaches redacted text, with and without `embeddingModel` and `retrieverModel`. | ⛔ | P1 | You | No raw secret in the prompt |
| V6 | Status bar item and **RAG: Open Dashboard**; Calm, Pastel, Classic and high-contrast themes. | ⛔ | P2 | You | Readable in all themes |
| V7 | No "extension host unresponsive" warning during a first sync and a dashboard refresh. | ⛔ | P3 | You | Nothing reported |

## 3. Compiler-based (T2) analysis (Epic 2)

| ID | Task | Status | Priority | Owner | Done when |
| :-- | :--- | :---: | :---: | :---: | :--- |
| A1 | Approve or reject the narrow exception that lets the plugin delete its own staging copy outside the workspace (plan §9). Everything below depends on it. | ✅ | P2 | You | Decision recorded |
| A2 | Staging copy with guarded cleanup: plugin-created folder under global storage, marker file, real-path check. | ✅ | P2 | Agent | Refuses every other path in tests |
| A3 | Workspace Trust and per-source consent before any indexer runs, with an untrusted-workspace test. Highest-rated threat: must exist before A5 ships. | ✅ | P1 | Agent | Untrusted workspace runs nothing |
| A4 | Check the SCIP indexers against the Tech Radar and confirm they can be installed. | 🟡 | P2 | You | Allowed tools listed |
| A5 | Run `scip-typescript`, `scip-python` and `scip-java`; redact output; store links with confidence 4. | 🟡 | P2 | You + Agent | Failed run records a coverage gap |
| A6 | Bind runs through `snapshot_active_runs` (schema exists, nothing writes it); report tier per language in freshness. | ✅ | P2 | Agent | No duplicate symbols after merge |

A1: approved by sguisse on 2026-12-30. The plugin may delete a staging folder that it created itself, under its global storage, carrying its marker file. Nothing else outside the workspace.

A3: the dialog was run with a stubbed `vscode` API; see it in VS Code with V1.

A4: partial. `scip-typescript` (Apache-2.0) and `scip-python` (MIT) install from npm and ran. Remaining: the Tech Radar check (not done: the owner asked for no Decathlon skills), and `scip-java`, which is not installed here.

A5: partial. TypeScript, TSX, JavaScript and Python verified on the test project (62 compiler links). Remaining: run `scip-java` once it is installed. Failures and missing tools record a coverage gap.

## 4. Extraction coverage

| ID | Task | Status | Priority | Owner | Done when |
| :-- | :--- | :---: | :---: | :---: | :--- |
| E1 | Define how Mermaid `.mmd` and Markdown link to code. The plan names them but gives no rule. | ✅ | P2 | You | Rule written in the plan |
| E2 | Link `.mmd` and Markdown (`DOCUMENTS` links) by the E1 rule. Today they are only inventoried. | ✅ | P2 | Agent | Impact reaches the diagram in a spec |
| E3 | Define precision and recall floors for the five languages (Epic 2 gate). Today the Golden Corpus demands exact matches. | ⬜ | P2 | You + Agent | Floors asserted in a spec |
| E4 | AsyncAPI contract extractor (plan §4). | ✅ | P3 | Agent | Producer and consumer linked in a spec |
| E5 | Protobuf contract extractor (plan §4). | ⛔ | P3 | You + Agent | Client and server linked in a spec |
| E6 | Environment variable names set in Terraform and Kubernetes files link to the code that reads them. | ✅ | P3 | Agent | Change reaches module readers |
| E7 | Detect modules from `settings.gradle`, `pnpm-workspace.yaml`, npm workspaces and `tsconfig` references. Today only per-folder build files count. | ✅ | P3 | Agent | Monorepo spec for each |
| E8 | `commit` snapshots: schema and cleanup exist, but nothing creates them. Build them or remove them from the plan. | ⬜ | P3 | You + Agent | Plan and code agree |

E1 rule (sguisse, 2026-12-30): only real file links count. That is a relative Markdown link (`[x](../app/pricing.py)`), a reference definition (`[x]: ../app/pricing.py`) and a Mermaid `click Node "path"` statement, in `.md` and `.mmd` files. Names in text or in diagram boxes link nothing.

E5: waiting (owner, 2026-12-30). The plan gives no key format for an RPC and names no gRPC library.

E6 (sguisse, 2026-12-30): environment variable names from Terraform files and Kubernetes descriptors. Terraform is read line by line, so computed names are missed, and a separate infrastructure repository added as another source does not link.

E7: npm and pnpm packages are found by their `package.json`, so `pnpm-workspace.yaml` and npm `workspaces` are not read. Only the root `settings.gradle` and `tsconfig.json` add modules.

## 5. Instance and database lifecycle (plan §2.2)

| ID | Task | Status | Priority | Owner | Done when | Comment |
| :-- | :--- | :---: | :---: | :---: | :--- | :--- |
| D1 | **Drop RAG database**: `^rag_` name check, `rag_catalog` check, typed confirmation, negative tests (threat T7). Or remove it from the plan. | ✅ | P2 | Agent | Wrong database can never be dropped | Command and RAG tab button. Not yet clicked in VS Code (V1). |
| D2 | Restart and Stop wait for a running sync worker instead of cutting it off. | ✅ | P2 | Agent | Spec restarts during a sync | Covers any sync of the instance: this window, another one, an agent, or one that outlived VS Code. |
| D3 | **Rebuild source** with confirmation. Today it takes Remove, then Sync. | 🟡 | P3 | Agent | One action rebuilds one source | Partial. Run with a stubbed `vscode` API. Remaining: run it in VS Code with 3.3.1. |

## 6. MCP and agents (plan §6)

| ID | Task | Status | Priority | Owner | Done when | Comment |
| :-- | :--- | :---: | :---: | :---: | :--- | :--- |
| M1 | Test MCP protocol `2026-07-28`; only `2025-11-25` is tested. | ✅ | P2 | Agent | Specs pass on both | The stdio server already served both; only the spec was missing. |
| M2 | Freshness in every answer: add redaction-rule drift and last sync time (for example to `rag_list_sources`). | ✅ | P3 | Agent | Agent can see an outdated index | Every MCP answer carries `indexState`. |
| M3 | Preview a diff before writing `.mcp.json` for external agents. Today the configuration is copied to the clipboard. | 🟡 | P3 | Agent | Diff shown, then file written | Partial. Run with a stubbed `vscode` API. Remaining: see the diff in VS Code. Uses the built-in diff, not `AiChatYamlDiffService` as plan §6 says. |

## 7. Quality and release

| ID | Task | Status | Priority | Owner | Done when | Comment |
| :-- | :--- | :---: | :---: | :---: | :--- | :--- |
| R1 | Add the threat model to Git, which ignores `_specs`: `git add -f _specs/rag-threat-model.md`. | ✅ | P1 | You | File is in a commit | Committed in `079a88e`. |
| R2 | Write the CHANGELOG entry. It still says only "Initial release". | ✅ | P2 | Agent | RAG features listed | |
| R3 | Raise the version from `3.1.0`, which several different builds have used; package and install. | ✅ | P2 | Agent | New version installed | Now 3.3.1. |
| R4 | Clear the lint size warnings (`sync.service.ts`, `rag-epic0.spec.ts`). | ✅ | P3 | Agent | `npm run lint` shows 0 warnings | |
| R5 | Freeze the plan: retitle it (it still says "Epic 0 Baseline") and record the final status and deviations. | ✅ | P3 | Agent | Plan matches the code | |

## 8. Parked (not needed to finish the plan)

| ID | Task | Status | Priority | Owner | Starts when |
| :-- | :--- | :---: | :---: | :---: | :--- |
| K1 | Epic 7: shared team PostgreSQL with row-level security and CI baselines. | 💤 | P4 | You | Formal enterprise request |
| K2 | Epic 8: Cytoscape.js graph canvas. | 💤 | P4 | You | Confirmed user demand |

## 9. Dashboard requests (owner, 2026-12-30)

| ID | Task | Status | Priority | Owner | Done when | Comment |
| :-- | :--- | :---: | :---: | :---: | :--- | :--- |
| U1 | Instance card: JDBC URL, user and masked password after **Database**, usable from DBeaver. | ✅ | P1 | Agent | A password login over TCP works | Owner decision: TCP on `127.0.0.1` with a generated password; replaces the plan's "no TCP port, no password" rule. Login checked with `psql`, not DBeaver. Restart an already running instance to enable it. |
| U2 | Red **Stop** button that stops a running sync at any time. | ✅ | P1 | Agent | A stopped sync leaves the index consistent | The source being written is rolled back; finished sources stay. |
| U3 | A sync keeps running when VS Code closes. On reopening, **Sync** is disabled and **Stop** shows the sync's PID in its tooltip. | ✅ | P1 | Agent | Spec finds and stops a sync whose starter exited | Checked by killing a stand-in extension host, not by closing VS Code. |
| U4 | Test project in `dev-tools/rag/tests/project-to-test`: React 19 calling Spring and FastAPI, Spring calling FastAPI, with the links retrievable. | ✅ | P1 | Agent | The links are exactly the expected ones in a spec | It found that Spring mappings without parentheses were ignored; fixed in 3.3.1. |

## Suggested order

1. **You:** V1–V7 in VS Code.
2. **You:** try the **Summaries** checkbox and **Compiler analysis…** during V1.
3. **Agent:** nothing is left that needs no decision or check from you.
4. **You:** A4 (Tech Radar check, install `scip-java` if you need Java), then E3, E5 and E8 each need an answer.
