-- source.sql (v5.1: ordered multi-chunks, named symbol anchor, live T2 runs, RESTRICT GC safety)
CREATE TABLE IF NOT EXISTS chunks (
    chunk_sha        TEXT PRIMARY KEY,
    content          TEXT NOT NULL CHECK (length(content) <= 32000),
    redaction_count  INT  NOT NULL DEFAULT 0,
    search_tsv       TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX IF NOT EXISTS chunks_tsv ON chunks USING GIN (search_tsv);

-- unit_id = sha256(source_id, rel_path, content_sha, fingerprint)
CREATE TABLE IF NOT EXISTS units (
    unit_id       TEXT PRIMARY KEY,
    rel_path      TEXT NOT NULL,
    module        TEXT NOT NULL DEFAULT '',
    content_sha   TEXT NOT NULL,
    fingerprint   TEXT NOT NULL,
    language      TEXT NOT NULL,
    parse_status  TEXT NOT NULL DEFAULT 'ok' CHECK (parse_status IN ('ok', 'partial', 'skipped', 'error')),
    parse_error   TEXT,
    UNIQUE (unit_id, rel_path)
);

-- symbol_id = sha256(unit_id, kind, name, name_line, name_col): unique across sources, safe for Lombok members
CREATE TABLE IF NOT EXISTS symbols (
    symbol_id       TEXT PRIMARY KEY,
    unit_id         TEXT NOT NULL REFERENCES units ON DELETE CASCADE,
    kind            TEXT NOT NULL,
    name            TEXT NOT NULL,
    qualified_name  TEXT NOT NULL,
    signature       TEXT,
    name_line       INT  NOT NULL,
    name_col        INT  NOT NULL,
    start_line      INT  NOT NULL,
    end_line        INT  NOT NULL,
    search_tokens   TEXT NOT NULL DEFAULT '',
    search_tsv      TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('simple', name), 'A') ||
                        setweight(to_tsvector('simple', qualified_name), 'B') ||
                        setweight(to_tsvector('english', search_tokens), 'C')
                    ) STORED,
    UNIQUE (unit_id, kind, name, name_line, name_col)
);
CREATE INDEX IF NOT EXISTS symbols_tsv   ON symbols USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS symbols_qname ON symbols USING GIN (qualified_name public.gin_trgm_ops);

-- Deterministic multi-chunk mapping for symbols/files > 32,000 chars (prevents CHECK failures)
CREATE TABLE IF NOT EXISTS symbol_chunks (
    symbol_id    TEXT NOT NULL REFERENCES symbols ON DELETE CASCADE,
    chunk_index  INT  NOT NULL CHECK (chunk_index >= 0),
    chunk_sha    TEXT NOT NULL REFERENCES chunks ON DELETE RESTRICT,
    PRIMARY KEY (symbol_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS symbol_chunks_sha ON symbol_chunks (chunk_sha);

-- One vector per chunk and embedding model; the HNSW index per model is created by the sync
CREATE TABLE IF NOT EXISTS chunk_embeddings (
    chunk_sha   TEXT NOT NULL REFERENCES chunks ON DELETE CASCADE,
    model_id    TEXT NOT NULL,
    dimensions  INT  NOT NULL CHECK (dimensions BETWEEN 1 AND 4000),
    embedding   public.halfvec NOT NULL,
    PRIMARY KEY (chunk_sha, model_id)
);

-- One description per chunk, model and prompt; only used to compute embeddings
CREATE TABLE IF NOT EXISTS chunk_summaries (
    chunk_sha       TEXT NOT NULL REFERENCES chunks ON DELETE CASCADE,
    llm_model       TEXT NOT NULL,
    prompt_version  INT  NOT NULL,
    summary         TEXT NOT NULL,
    PRIMARY KEY (chunk_sha, llm_model, prompt_version)
);

CREATE TABLE IF NOT EXISTS defs (
    symbol_id  TEXT NOT NULL REFERENCES symbols ON DELETE CASCADE,
    key        TEXT NOT NULL,
    PRIMARY KEY (symbol_id, key)
);
CREATE INDEX IF NOT EXISTS defs_key ON defs (key);

-- Whole-project (T2) runs; links with run_id NULL are incremental per-file facts
CREATE TABLE IF NOT EXISTS analysis_runs (
    run_id        TEXT PRIMARY KEY,
    analyzer      TEXT NOT NULL,
    version       TEXT NOT NULL,
    manifest_sha  TEXT NOT NULL CHECK (manifest_sha <> ''),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS links (
    symbol_id   TEXT     NOT NULL REFERENCES symbols ON DELETE CASCADE,
    key         TEXT     NOT NULL,
    kind        TEXT     NOT NULL REFERENCES rag_catalog.link_kinds,
    confidence  SMALLINT NOT NULL CHECK (confidence BETWEEN 0 AND 5),
    line        INT,
    run_id      TEXT REFERENCES analysis_runs ON DELETE CASCADE,
    UNIQUE NULLS NOT DISTINCT (symbol_id, key, kind, run_id)
);
CREATE INDEX IF NOT EXISTS links_key ON links (key);
CREATE INDEX IF NOT EXISTS links_run ON links (run_id) WHERE run_id IS NOT NULL;

-- 'commit' snapshots are immutable; each worktree has one mutable 'working' snapshot
CREATE TABLE IF NOT EXISTS snapshots (
    snapshot_id   TEXT PRIMARY KEY,
    worktree_id   TEXT NOT NULL,
    branch_name   TEXT NOT NULL DEFAULT '',
    commit_sha    TEXT NOT NULL DEFAULT '',
    kind          TEXT NOT NULL CHECK (kind IN ('commit', 'working')),
    generation    INT  NOT NULL DEFAULT 0,
    manifest_sha  TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_working_snapshot ON snapshots (worktree_id) WHERE kind = 'working';

-- T2 runs bound to each snapshot. Bind a run in the same transaction that inserts it.
CREATE TABLE IF NOT EXISTS snapshot_active_runs (
    snapshot_id  TEXT NOT NULL REFERENCES snapshots ON DELETE CASCADE,
    analyzer     TEXT NOT NULL,
    run_id       TEXT NOT NULL REFERENCES analysis_runs ON DELETE CASCADE,
    PRIMARY KEY (snapshot_id, analyzer)
);

-- A bound run counts only while its manifest still matches the snapshot
CREATE OR REPLACE VIEW live_runs AS
SELECT a.snapshot_id, a.run_id
FROM snapshot_active_runs a
JOIN snapshots s ON s.snapshot_id = a.snapshot_id
JOIN analysis_runs r ON r.run_id = a.run_id
WHERE r.manifest_sha = s.manifest_sha;

-- ON DELETE RESTRICT prevents retention GC from deleting units referenced by an active snapshot
CREATE TABLE IF NOT EXISTS snapshot_units (
    snapshot_id  TEXT   NOT NULL REFERENCES snapshots ON DELETE CASCADE,
    rel_path     TEXT   NOT NULL,
    unit_id      TEXT   NOT NULL,
    mtime_ms     BIGINT NOT NULL,
    size_bytes   BIGINT NOT NULL,
    PRIMARY KEY (snapshot_id, rel_path),
    FOREIGN KEY (unit_id, rel_path) REFERENCES units (unit_id, rel_path) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS snapshot_units_unit ON snapshot_units (unit_id);
