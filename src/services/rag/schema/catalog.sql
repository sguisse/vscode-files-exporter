-- catalog.sql (PostgreSQL 19 + pg_trgm + pgvector)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS rag_catalog;

CREATE TABLE IF NOT EXISTS rag_catalog.metadata (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO rag_catalog.metadata (key, value) VALUES
    ('schema_major_version', '1'),
    ('redaction_ruleset_sha', '')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS rag_catalog.schema_migrations (
    schema_name  TEXT NOT NULL,
    version      INT  NOT NULL,
    checksum     TEXT NOT NULL,
    applied_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (schema_name, version)
);

CREATE TABLE IF NOT EXISTS rag_catalog.sources (
    source_id     TEXT PRIMARY KEY,
    schema_name   TEXT NOT NULL UNIQUE CHECK (schema_name ~ '^src_[a-z0-9_]{1,59}$'),
    root_path     TEXT NOT NULL UNIQUE,
    kind          TEXT NOT NULL CHECK (kind IN ('workspace', 'external')),
    service_name  TEXT,
    git_remote    TEXT,
    added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rag_catalog.modules (
    source_id   TEXT NOT NULL REFERENCES rag_catalog.sources ON DELETE CASCADE,
    module      TEXT NOT NULL,
    rel_path    TEXT NOT NULL,
    build_tool  TEXT,
    PRIMARY KEY (source_id, module)
);

-- consumes: symbol depends on key
-- provides: behavior change in symbol changes what consumers of key see
CREATE TABLE IF NOT EXISTS rag_catalog.link_kinds (
    kind  TEXT PRIMARY KEY,
    role  TEXT NOT NULL CHECK (role IN ('consumes', 'provides'))
);

INSERT INTO rag_catalog.link_kinds (kind, role) VALUES
    ('CALLS', 'consumes'), ('CALLS_REMOTE', 'consumes'), ('IMPORTS', 'consumes'),
    ('INHERITS', 'consumes'), ('IMPLEMENTS', 'consumes'), ('USES_TYPE', 'consumes'),
    ('READS_CONFIG', 'consumes'), ('CONSUMES_EVENT', 'consumes'), ('READS_TABLE', 'consumes'),
    ('CONFIGURED_BY', 'consumes'), ('DEPLOYED_BY', 'consumes'),
    ('TESTS', 'consumes'), ('DOCUMENTS', 'consumes'),
    ('EXPOSES', 'provides'), ('PRODUCES_EVENT', 'provides'),
    ('WRITES_TABLE', 'provides'), ('OVERRIDES', 'provides')
ON CONFLICT (kind) DO UPDATE SET role = EXCLUDED.role;
