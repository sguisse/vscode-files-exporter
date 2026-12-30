import { Client, type Pool } from 'pg';
import type { ConnectionProfile } from '../../interfaces/rag/rag.interface.ts';

// A sync names its database session after its process, so that any window can find and stop it
export const SYNC_SESSION_PREFIX = 'vfe-rag-sync:';

/** Holds the one-sync-per-database lock. End the returned session when the sync is over. */
export async function announceSync(profile: ConnectionProfile): Promise<Client> {
    const session = new Client({
        host: profile.socketDir, port: profile.port, database: profile.databaseName,
        application_name: `${SYNC_SESSION_PREFIX}${process.pid}`
    });
    // The user may stop the instance; the sync's own queries then report it
    session.on('error', () => undefined);
    await session.connect();
    const lock = await session.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext('vfe-rag-sync')) AS locked");
    if (!lock.rows[0].locked) {
        await session.end();
        throw new Error('A sync is already running for this workspace.');
    }
    return session;
}

/** The process running a sync of this database, or null. */
export async function runningSyncPid(pool: Pool): Promise<number | null> {
    const found = await pool.query<{ application_name: string }>(
        `SELECT a.application_name FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
         WHERE l.locktype = 'advisory' AND a.datname = current_database() AND a.application_name LIKE $1`,
        [`${SYNC_SESSION_PREFIX}%`]
    );
    const name = found.rows[0]?.application_name;
    return name ? Number(name.slice(SYNC_SESSION_PREFIX.length)) : null;
}

/** Ends a sync process. Its open transaction is rolled back by PostgreSQL. */
export function killSync(pid: number): void {
    // Never this process, never a process group
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) {
        return;
    }
    try {
        process.kill(pid);
    } catch (error) {
        // Already gone
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
            throw error;
        }
    }
}
