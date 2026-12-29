DELETE FROM snapshots WHERE snapshot_id IN (
    SELECT snapshot_id FROM (
        SELECT snapshot_id, row_number() OVER (PARTITION BY branch_name ORDER BY created_at DESC, snapshot_id) AS age
        FROM snapshots WHERE kind = 'commit'
    ) ranked WHERE age > 5
);
DELETE FROM units u WHERE NOT EXISTS (SELECT 1 FROM snapshot_units su WHERE su.unit_id = u.unit_id);
DELETE FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM symbol_chunks sc WHERE sc.chunk_sha = c.chunk_sha);
DELETE FROM analysis_runs r WHERE NOT EXISTS (SELECT 1 FROM snapshot_active_runs a WHERE a.run_id = r.run_id);
