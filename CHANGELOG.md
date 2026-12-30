# Change Log

All notable changes to the "vscode-files-exporter" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added

- **Summaries (optional):** a checkbox next to **Sync** (or `filesExporter.rag.summaries`) has a local model describe the code before it is embedded. It makes the sync much slower and needs an embedding model.
- **Compiler analysis (optional):** **Compiler analysis…** resolves calls and types with `scip-typescript`, `scip-python` and `scip-java`, on a temporary copy, after you allow each source. You install the tools.
- **Terraform and Kubernetes variables** link to the code that reads them. Only names are stored.
- **Markdown and Mermaid file links** tie documents to the files they link.

### Changed

- The first sync after this update re-reads every file.

## [3.3.1] - 2026-12-30

### Fixed

- Spring mappings written without parentheses, such as `@PostMapping`, are now linked to their clients.

## [3.3.0] - 2026-12-30

### Added

- **Rebuild source** in the RAG tab: drops one source's index and reads it again after confirmation. Its approval is kept.
- **Database tools:** the instance also accepts a password login on `127.0.0.1` (`filesExporter.rag.port`, default 54329). The RAG tab shows the JDBC URL, user and masked password with a copy button. Restart the instance to enable it.
- **Stop sync:** a red button ends a running sync. After reopening VS Code, it shows the process ID of the sync that is still running.
- **Drop Database:** deletes this workspace's index after its database name is typed.
- **AsyncAPI channels** are linked to the Kafka producers and consumers of their topics.
- **Write to `.mcp.json`:** *Copy MCP Server Configuration* can add the server to the workspace file, after showing the diff.
- **Workspace module detection:** the root `settings.gradle` includes and `tsconfig.json` references name modules even without a build file.
- **Every MCP answer** reports each source's last sync time, indexed commit and redaction-rule drift.

### Changed

- Stop and Restart wait for a running sync instead of cutting it off.
- A sync runs in its own process: it survives closing VS Code, and only one runs per workspace.
- An embedding model that a sync loaded is unloaded when the sync ends.
- The first sync after this update re-reads every file.

## [3.2.0] - 2026-12-30

### Added

- **Local RAG index** (macOS / Linux): indexes the workspace and approved external folders into a dedicated local PostgreSQL 19 + `pgvector` instance that listens on a Unix socket only. Monorepo modules are detected from `pom.xml`, Gradle, `package.json` and `pyproject.toml`.
- **Code links:** symbols and calls for TypeScript, TSX, JavaScript, Java and Python; HTTP routes and clients, OpenAPI, Kafka, SQL and ORM tables, configuration keys (names only, never values), and test coverage reports. Other files are inventoried.
- **Architecture rules:** `.rag/arch-rules.yaml` checked by `rag_query_arch_rules`.
- **RAG tab, status bar item and dashboard:** instance lifecycle, sync, indexed sources and a query console to search, read redacted source and list dependents.
- **External sources** with per-path approval, added from the dashboard or `.vscode/files-exporter.rag.json`.
- **MCP tools** (`rag_*`) for agents, including `rag_search`, `rag_blast_radius`, `rag_trace_call_path` and `rag_affected_tests`. Agents can start a sync only when `filesExporter.rag.allowWriteTriggers` is enabled.
- **AI Chat + RAG:** attaches files matching the prompt as redacted text.
- **Semantic search (optional):** `filesExporter.rag.embeddingModel` uses a local Ollama embedding model to rank by meaning as well as words. Without a running model, search uses words only.
- **Model re-ranking (optional):** `filesExporter.rag.retrieverModel` uses a local model to order results with a reason. It never removes a result and only contacts `http://localhost`.
- **Secret redaction** for known secret formats and secret-named assignments. Other shapes are not detected.
