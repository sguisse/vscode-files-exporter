# Threat Model — Local RAG Index

- **Plan:** [rag-integration-master-plan-v5.1.md](../docs/plans/rag-integration-master-plan-v5.1.md) §8.1
- **Date:** 2026-12-29
- **Scope:** dedicated PostgreSQL 19 instance, indexer, MCP server and AI Chat references on one developer machine.
- **Score:** likelihood × impact. P0 16–25, P1 9–15, P2 4–8.
- **Due:** the exit of the epic that delivers the control.

## Assets and trust boundaries

| Asset | Boundary crossed |
| :--- | :--- |
| Source code and the secrets it contains | Repository → index → LLM (AI Chat, MCP client) |
| Developer machine | Repository files and settings → extension |
| RAG PostgreSQL instance | Local processes → Unix socket, or `127.0.0.1` with a password |

## Threats

| ID | Threat | L × I | Priority | Owner | Due | Control | Status |
| :-- | :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| T1 | Secret leaks via snippet, attachment or log | 4×5=20 | P0 | sguisse | Epic 1 | Redaction before storage and again on every query result; `.env` and key files never read; configuration files keep key names only; `rag-mcp` references never read or upload the raw file; bounded regular expressions | Implemented; seeded, fuzz and timing tests (`rag-epic1.spec.ts`, `rag-security.spec.ts`) |
| T2 | Hostile build or tool runs during compiler analysis | 4×5=20 | P0 | sguisse | Done 2026-12-30 | Runs only on demand, in a trusted workspace, after a consent dialog per source (kept on this machine) that says Java runs the project's build. Tools come from machine settings or `PATH`, never from an indexed source. Only listed files are copied (no `.env`, keys or links) to the plugin's `rag-staging` folder; only a marked copy there is ever removed. `rag_trigger_sync` never runs the tools. Output is redacted | Implemented; `t2/t2.spec.ts`, `t2/staging.spec.ts`, `rag-security.spec.ts`. The dialog itself was run with a stubbed `vscode` API |
| T3 | Repository file adds private external folders | 3×5=15 | P1 | sguisse | Epic 1 | Per-machine modal approval; `/`, `$HOME` ancestors and overlaps refused; symlinks skipped; at most 20 proposals | Implemented; hostile-file test in `rag-security.spec.ts`. The modal itself is not tested |
| T4 | Workspace settings hijack `pgBinDir`, data path or retriever URL | 3×5=15 | P1 | sguisse | Epic 1 (paths), Epic 5 (URL) | `"scope": "machine"`; extension stays disabled in Restricted Mode; the retriever talks to `http://localhost` only, follows no redirect and refuses Ollama cloud models | Implemented; manifest test in `rag-security.spec.ts`, loopback and cloud-model tests in `rag-retriever.spec.ts` |
| T5 | Repository rule file injects SQL | 3×4=12 | P1 | sguisse | Epic 4 | Strict schema; rules compiled to parameterized queries on a read-only session with `statement_timeout` | Implemented; hostile-file and fuzz tests in `rag-security.spec.ts` |
| T6 | Prompt injection through repository text | 4×3=12 | P1 | sguisse | Epic 1 | Read-only MCP sessions; invisible characters stripped from the whole response; per-response nonce wrapper; user reviews AI Chat attachments | Implemented; MCP injection test in `rag-security.spec.ts` |
| T7 | `DROP DATABASE` removes the wrong database | 2×4=8 | P2 | sguisse | Epic 5 | `^rag_` name, `rag_catalog` check, typed confirmation | Implemented; negative tests in `instance.spec.ts` |
| T8 | Another local account reaches PostgreSQL | 2×4=8 | P2 | sguisse | Epic 0 | Unix socket mode `0700` with `peer`. TCP only on `127.0.0.1`, `scram-sha-256`, this user's role, random 16-character password in a `0600` file (sguisse, 2026-12-30, for database tools); every other host rule rejects | Implemented; tests in `rag-epic0.spec.ts`, `rag-security.spec.ts` and `instance.spec.ts` |
| T9 | An agent changes the index through MCP | 2×3=6 | P2 | sguisse | Epic 4 | `rag_trigger_sync` absent unless the machine-scoped `allowWriteTriggers` is on; it re-indexes only sources already indexed | Implemented; opt-in test in `rag-security.spec.ts` |

## Residual risks

- A source the user allows for compiler analysis is trusted: its build runs with this user's rights. The staging copy limits writes to the sources, not what a build can reach on the machine.
- Redaction matches known formats and secret-named assignments. A secret in another shape is indexed as is.
- The index is unencrypted and relies on disk encryption.
- Accepted by sguisse on 2026-12-30: the password logs in as the instance's superuser, so whoever holds it can change the index and run commands as this user. Only this user can read it, but it stays in the clipboard after **Copy**.
- File paths are indexed unredacted.
- Indexed text reaches whichever LLM the user or MCP client sends it to.
- The retriever, the embedding model and the optional summary model receive the prompt or redacted source on the configured local server. A server on localhost that forwards to a remote model (a proxy) is not detected. All refuse non-`localhost` URLs and Ollama cloud models (`rag-embedding.spec.ts`).
- Repository text could steer what the summary model writes. Summaries are redacted, only feed the embeddings and are never shown to an agent, so the effect is limited to ranking.

## Sign-off: build or reuse (plan §9)

**Signed by sguisse on 2026-12-29.** `graphify` and `codebase-memory-mcp` already extract code graphs. This project builds only what they lack: the redaction boundary, contract-aware impact across sources, and export and AI Chat integration.
