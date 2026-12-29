import type { Pool } from 'pg';
import type { ImpactStepRow, ImpactTransactionRunner, QueryFn } from './impact';

/** Runs impact steps on one pooled connection, in one read-only snapshot with a per-statement timeout. */
export function createImpactTransactionRunner(pool: Pool): ImpactTransactionRunner {
    return {
        async withRepeatableReadTransaction<TResult>(
            timeoutMs: number,
            work: (query: QueryFn) => Promise<TResult>
        ): Promise<TResult> {
            // 0 would disable statement_timeout
            if (!(timeoutMs > 0)) {
                throw new Error(`Impact time budget must be above 0 ms: ${timeoutMs}`);
            }
            const client = await pool.connect();
            let broken = false;
            try {
                await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
                await client.query("SELECT set_config('statement_timeout', $1, true)", [String(Math.ceil(timeoutMs))]);
                const result = await work((sql, params) => client.query<ImpactStepRow>(sql, [...params]));
                // After a cancelled statement, COMMIT rolls back without error
                await client.query('COMMIT');
                return result;
            } catch (error) {
                await client.query('ROLLBACK').catch(() => {
                    broken = true;
                });
                throw error;
            } finally {
                client.release(broken);
            }
        }
    };
}
