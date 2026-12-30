import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

// The only code that deletes outside a workspace (AGENTS.md, removal guardrail exception of 2026-12-30)
export const STAGING_MARKER = '.vfe-rag-staging';
const STAGING_FOLDER = 'rag-staging';
const COPY_PREFIX = 'copy-';

/** A private copy of the listed files of a source. The marker names the process that owns it. */
export async function createStaging(base: string, sourceRoot: string, files: readonly string[]): Promise<string> {
    if (basename(base) !== STAGING_FOLDER) {
        throw new Error(`Staging copies are only made in a ${STAGING_FOLDER} folder.`);
    }
    await mkdir(base, { recursive: true, mode: 0o700 });
    const copy = await mkdtemp(join(base, COPY_PREFIX));
    await writeFile(join(copy, STAGING_MARKER), String(process.pid));
    for (const file of files) {
        const from = resolve(sourceRoot, file);
        const to = resolve(copy, file);
        // Links are not followed, and no path may lead out of either folder
        if (from.startsWith(resolve(sourceRoot) + sep) && to.startsWith(copy + sep)
            && (await lstat(from).catch(() => null))?.isFile()) {
            await mkdir(dirname(to), { recursive: true });
            await copyFile(from, to);
        }
    }
    return copy;
}

async function isStagingCopy(base: string, target: string): Promise<boolean> {
    // lstat: a link with the right name must not be followed
    const info = await lstat(target);
    const realBase = await realpath(base);
    const real = await realpath(target);
    return info.isDirectory() && basename(realBase) === STAGING_FOLDER && dirname(real) === realBase
        && basename(real).startsWith(COPY_PREFIX) && (await lstat(join(real, STAGING_MARKER))).isFile();
}

/** Removes a copy made by `createStaging`, and nothing else. */
export async function removeStaging(base: string, target: string): Promise<void> {
    if (!(await isStagingCopy(base, target).catch(() => false))) {
        throw new Error(`Refusing to remove ${target}: it is not a staging copy of this plugin.`);
    }
    await rm(await realpath(target), { recursive: true, force: true });
}

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/** A stopped sync cannot clean up: the next analysis does. */
export async function removeAbandoned(base: string): Promise<void> {
    for (const name of await readdir(base).catch(() => [])) {
        const copy = join(base, name);
        const owner = Number(await readFile(join(copy, STAGING_MARKER), 'utf8').catch(() => ''));
        if (name.startsWith(COPY_PREFIX) && Number.isInteger(owner) && owner > 0 && !alive(owner)) {
            await removeStaging(base, copy);
        }
    }
}
