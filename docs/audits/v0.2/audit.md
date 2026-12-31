# 🕵️ RAG Audit & Evolutive Tool-Call Manifest

| Field | Value |
| :--- | :--- |
| **Audit Scope** | `vscode-file-exporter` RAG process, MCP/retriever loop, BMAD V6.12 integration |
| **Stance** | Zero-concession Principal Auditor |
| **Verdict** | **CONDITIONAL / NOT READY FOR UNSUPERVISED EXTERNAL TOOL CALLS** |
| **Target Format** | Ready-to-copy Markdown manifest (no backtick collisions) |

---

## 🔍 1. Executive Verdict & Audit Findings

The RAG architecture in `vscode-file-exporter` has strong foundational engineering—Unix-socket PostgreSQL 19 + `pgvector` isolation, redaction invariants, a bounded local MCP retriever loop, and an explicit BMAD audit spine—but it is **not yet safely evolutive** for arbitrary external tool calls such as **Graphify** or an unspecified second tool (`-`)[cite: 1, 3, 12, 13, 14].

### 🚨 Blocking Audit Findings (No Concession)

| ID | Severity | Finding | Evidence & Impact |
| :--- | :--- | :--- | :--- |
| **AUD-01** | **CRITICAL** | **Unscoped / Incomplete External Tool Contract** | The prompt leaves the second external tool blank (`-`) and provides no schema, trust tier, or egress contract for **Graphify**. Calling external graph tools without a capability manifest breaks zero-phantom-claims and trust boundaries[cite: 3, 12]. |
| **AUD-02** | **HIGH** | **Multi-Tenant & Cross-Repo Isolation Defects** | `rag_arch_rules.rule_id` global primary key collisions, cross-repo edge leakage, missing RLS DDL policies, shared `(repo_id, branch)` watermarks, and only 2 of 9 MCP tools accepting `repo_id`[cite: 12]. |
| **AUD-03** | **HIGH** | **Vector Index & Rename Drift** | `halfvec` HNSW indexes are dimension-scoped rather than strictly model-isolated, models above 4,000 dims lack HNSW indexing, and `node_id` coupling to branch/path causes rename/branch churn[cite: 12]. |
| **AUD-04** | **HIGH** | **Egress & Trust-Boundary Contradictions** | Loopback-only guards exist for the local retriever, yet MCP results still leave to cloud/agent models, workspace settings lack Workspace Trust gating, and local proxies are undetectable[cite: 12]. |
| **AUD-05** | **MEDIUM** | **Write-Trigger & Side-Effect Coupling** | Agents can trigger syncs only behind `allowWriteTriggers`, and `OllamaProvider.disconnect()` historically risked broader model eviction until model-scoped `keep_alive: 0` is enforced[cite: 12]. |

---

## ⚙️ 2. How the RAG Process Works Today

1. **Ingestion & Scoping:** Scans workspace and approved external sources while honoring exclusions, monorepo manifests, and redaction rules before persistence or embedding[cite: 12, 13].
2. **Storage & Indexing:** Persists relational/graph entities and optional `halfvec` embeddings in PostgreSQL 19 + `pgvector` (with `PGlite` / `PostgreSQL` port-and-adapter targets in the revised spine)[cite: 12].
3. **Retrieval & MCP Loop:** Exposes read-only MCP tools (`rag_search`, `rag_blast_radius`, `rag_trace_call_path`, `rag_affected_tests`, `rag_get_code_snippet`, `rag_check_freshness`) and runs a bounded local LLM retriever loop (`<= 5` turns, `<= 25s`, `<= 25` files) with deterministic fallback[cite: 12].
4. **Delivery & Governance:** Attaches redacted chunks as `rag-mcp` references in AI Chat, surfaces status/drift in the VS Code UI, and feeds BMAD audit phases with evidence-backed ledgers and gates[cite: 1, 3, 12].

---

## 🚀 3. Evolutive External Tool-Call Assessment (Graphify & Pending Tool)

* **Verdict on Evolvability:** **Architecturally compatible via Ports & Adapters, operationally blocked until contracted.** The `IRagExtractorPlugin` / MCP dispatcher pattern can host external graph adapters, but **Graphify** cannot be treated as a trusted T2 compiler indexer by default[cite: 12].
* **Required Contract for Graphify (and the blank `-` slot):**
  * Declare `tool_id`, `trust_tier` (`T0_READONLY` vs `T2_STAGING_EXEC`), `network_policy` (`loopback_only` | `airgapped` | `approved_egress`), `input_redaction_required: true`, `max_output_tokens`, and `repo_scope_required: true`[cite: 12].
  * Route outputs through the same redaction, nonce-quarantine, and freshness-envelope gate as `rag-mcp` before attaching to AI Chat or BMAD ledgers[cite: 3, 12].
  * Reject any unregistered or blank (`-`) tool entry at `audit_config.py` / preflight validation time (`HALT` on missing contract)[cite: 3].

---

## 🛠️ 4. How to Make It Better (Concrete Remediation Plan)

1. **Enforce Strict Tenancy & Tool Scoping:** Require `repo_id`, `branch_snapshot`, and `redaction_ruleset_sha` on every MCP and external-tool call; scope `arch_rules` by `(repo_id, rule_id)` and enforce RLS/tenant predicates on shared Postgres[cite: 12].
2. **Fix Vector & Identity Invariants:** Decouple semantic/embedding keys from branch/path renames; enforce one partial HNSW index per `(model_id, dimensions)` with explicit fallback/dimension policy for models `> 4,000` dims[cite: 12].
3. **Add an External Tool Sandbox Gateway:** Place **Graphify** and future adapters behind a policy-checked sidecar/adapter that enforces Workspace Trust, staging-only execution, read-only default allowlists, and deterministic degradation when offline[cite: 12].
4. **Harden Egress & Lifecycle Telemetry:** Emit explicit egress-destination labels (never "zero cloud egress" when an agent uses a cloud model), enforce model-scoped `keep_alive: 0` unloads, and record every external tool call in BMAD Phase ledgers[cite: 3, 12].
5. **Automate Retrieval & Drift Gates:** Gate RAG/Graphify changes on `eval-retrieval.ts` (MRR@5, token reduction), index-plan assertions, and config-hash drift checks before L5 phases[cite: 3, 12].

---

## 🗺️ 5. RAG Process Flowchart (Concern-Colored, BPMN 2.0 Compatible)

```mermaid
flowchart TB
    classDef ingest fill:#E3F2FD,stroke:#1565C0,stroke-width:2px,color:#0D47A1
    classDef security fill:#FCE4EC,stroke:#AD1457,stroke-width:2px,color:#880E4F
    classDef storage fill:#E8F5E9,stroke:#2E7D32,stroke-width:2px,color:#1B5E20
    classDef ext fill:#FFF3E0,stroke:#EF6C00,stroke-width:2px,color:#E65100
    classDef retrieval fill:#EDE7F6,stroke:#5E35B1,stroke-width:2px,color:#311B92
    classDef gov fill:#ECEFF1,stroke:#455A64,stroke-width:2px,color:#263238

    subgraph POOL_INGEST["BPMN Pool: Ingestion & Delta Sync"]
        E_START(("Start: Sync / Audit Trigger")):::ingest
        T_SCOPE["Task: Resolve Config SSOT & Scope Exclusions"]:::ingest
        T_DELTA["Task: Git Diff / Merkle Reconciliation"]:::ingest
        T_EXTRACT["Task: AST, Config, Doc & Link Extraction"]:::ingest
    end

    subgraph POOL_SEC["BPMN Pool: Security & Trust Gate"]
        G_TRUST{"Gateway: Workspace Trust & Policy Valid?"}:::security
        T_REDACT["Task: In-Memory Redaction & Secret Gate"]:::security
        E_HALT(("End Event: HALT / Audit Block")):::security
    end

    subgraph POOL_STORE["BPMN Pool: Canonical Persistence"]
        T_UPSERT["Task: Transactional Graph & Chunk Upsert"]:::storage
        T_EMBED["Task: Resource-Guarded Embeddings & Summaries"]:::storage
        DS_PG[("Data Store: PG19 + pgvector / PGlite")]:::storage
    end

    subgraph POOL_EXT["BPMN Pool: Evolutive External Tools (MCP / SPI)"]
        G_EXT{"Gateway: Tool Contract & Blank Entry Check"}:::ext
        T_GRAPHIFY["Service Task: Graphify Adapter (Sandboxed)"]:::ext
        T_FUTURE["Service Task: Future Tool Slot (Contracted)"]:::ext
        T_QUARANTINE["Task: Output Redaction & Nonce Quarantine"]:::ext
    end

    subgraph POOL_RET["BPMN Pool: Retrieval & Agent Consumption"]
        T_HYBRID["Task: Hybrid RRF + CTE Blast Radius"]:::retrieval
        T_LOOP["Sub-Process: Bounded Retriever Loop (<=5 turns)"]:::retrieval
        T_ATTACH["Task: Attach Redacted Context (rag-mcp)"]:::retrieval
    end

    subgraph POOL_GOV["BPMN Pool: BMAD Audit & Finalization"]
        G_HITL{"Gateway: HITL Plan / Drift Gate"}:::gov
        T_LEDGER["Task: Write Phase Ledger & Evidence Check"]:::gov
        E_END(("End: Sealed Report & Artifacts")):::gov
    end

    E_START --> T_SCOPE --> G_TRUST
    G_TRUST -- "No / Drift" --> E_HALT
    G_TRUST -- "Yes" --> T_DELTA --> T_EXTRACT --> T_REDACT
    T_REDACT --> T_UPSERT --> DS_PG
    DS_PG --> T_EMBED --> DS_PG

    T_EXTRACT -. "Optional Plugin Dispatch" .-> G_EXT
    G_EXT -- "Invalid / Unspecified (-)" --> E_HALT
    G_EXT -- "Approved Graphify" --> T_GRAPHIFY --> T_QUARANTINE
    G_EXT -- "Approved Future Tool" --> T_FUTURE --> T_QUARANTINE
    T_QUARANTINE -. "Scoped Edges / Context" .-> T_UPSERT

    DS_PG --> T_HYBRID --> T_LOOP --> T_ATTACH --> G_HITL
    T_QUARANTINE --> T_LOOP
    G_HITL -- "Reject / Adjust" --> T_SCOPE
    G_HITL -- "Approved" --> T_LEDGER --> E_END
```

---

## 📦 6. Copy-Paste Manifest Block

```yaml
manifest_version: "1.0"
audit_subject: "vscode-file-exporter-rag"
bmad_alignment: "V6.12"
stance: "zero-concession"
verdict: "CONDITIONAL_BLOCK"
external_tools:
  - id: "graphify"
    status: "requires_contract"
    trust_tier: "T2_STAGING_READONLY_DEFAULT"
    egress_policy: "explicit_allowlist_redacted"
  - id: "unspecified_second_tool"
    status: "rejected_blank_entry"
    action: "HALT_UNTIL_DEFINED"
mandatory_remediations:
  - "AUD-01: Reject blank/uncontracted external tools in preflight"
  - "AUD-02: Enforce repo_id scoping, arch_rules composite keys, and RLS"
  - "AUD-03: Decouple node_id from branch/path renames; isolate HNSW per model+dims"
  - "AUD-04: Gate workspace DB hosts on Workspace Trust; label cloud egress accurately"
  - "AUD-05: Enforce model-scoped keep_alive: 0 and ledger external tool invocations"
diagram:
  format: "mermaid-flowchart-bpmn2-compatible"
  concerns:
    - "ingestion"
    - "security"
    - "storage"
    - "external-tools"
    - "retrieval"
    - "governance"
```
