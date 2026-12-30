import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, parse, sep } from 'node:path';
import type { RagSource, SourceRequest } from '../../interfaces/rag/rag.interface.ts';
import { scopedId } from './identity.util.ts';

function contains(parent: string, child: string): boolean {
    return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** The request whose canonical root is `rootPath`: sources are stored by real path, VS Code reports the path as opened. */
export async function findRequest(requests: readonly SourceRequest[], rootPath: string): Promise<SourceRequest | undefined> {
    for (const request of requests) {
        if (await realpath(request.rootPath).catch(() => null) === rootPath) {
            return request;
        }
    }
    return undefined;
}

/** Canonicalizes source roots; refuses `/`, `$HOME` or its ancestors, and overlapping sources. */
export async function resolveSources(requests: readonly SourceRequest[]): Promise<RagSource[]> {
    const home = await realpath(homedir());
    const sources: RagSource[] = [];
    for (const request of requests) {
        const rootPath = await realpath(request.rootPath);
        if (!(await stat(rootPath)).isDirectory()) {
            throw new Error(`RAG source is not a directory: ${rootPath}`);
        }
        if (rootPath === parse(rootPath).root || contains(rootPath, home)) {
            throw new Error(`Refusing to index ${rootPath}: it contains the home directory or the filesystem root.`);
        }
        const overlap = sources.find((other) => contains(other.rootPath, rootPath) || contains(rootPath, other.rootPath));
        if (overlap) {
            throw new Error(`RAG sources must not overlap: ${rootPath} and ${overlap.rootPath}`);
        }
        const sourceId = scopedId(basename(rootPath), rootPath);
        sources.push({ sourceId, schemaName: `src_${sourceId}`, rootPath, kind: request.kind });
    }
    return sources;
}
