import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isErrorCode } from './pg-installation.util.ts';

const execFileAsync = promisify(execFile);
export const PASSWORD_FILE = '.vfe-rag-password';

/** One line of a file in the data directory; empty when there is none. */
export async function readDataLine(dataDir: string, name: string, line = 0): Promise<string> {
    const text = await readFile(join(dataDir, name), 'utf8').catch((error: unknown) => {
        if (isErrorCode(error, 'ENOENT')) {
            return '';
        }
        throw error;
    });
    return text.split('\n')[line]?.trim() ?? '';
}

/** A password rule for this user from 127.0.0.1, ahead of the `reject` rules of `initdb`. */
export async function allowPasswordLogin(dataDir: string): Promise<void> {
    const file = join(dataDir, 'pg_hba.conf');
    const rule = `host all "${userInfo().username}" 127.0.0.1/32 scram-sha-256`;
    const rules = await readFile(file, 'utf8');
    if (!rules.split('\n').includes(rule)) {
        await writeFile(file, `${rule}\n${rules}`);
    }
}

/** Creates the password once, readable by its owner only, and gives it to the database role. */
export async function setPassword(dataDir: string, psql: string, socketArgs: readonly string[]): Promise<void> {
    await writeFile(join(dataDir, PASSWORD_FILE), randomBytes(12).toString('base64url'), { flag: 'wx', mode: 0o600 })
        .catch((error: unknown) => {
            if (!isErrorCode(error, 'EEXIST')) {
                throw error;
            }
        });
    const password = (await readDataLine(dataDir, PASSWORD_FILE)).replaceAll("'", "''");
    const running = execFileAsync(psql, [...socketArgs, '-d', 'postgres', '-Xq', '-v', 'ON_ERROR_STOP=1']);
    // On stdin, so that the password is not visible in the process list
    running.child.stdin?.end(`ALTER ROLE "${userInfo().username}" PASSWORD '${password}';`);
    await running;
}
