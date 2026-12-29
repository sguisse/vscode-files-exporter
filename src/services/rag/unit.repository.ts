import type { PoolClient } from 'pg';
import type { ParsedSymbol } from '../../interfaces/rag/rag.interface.ts';
import { sha256 } from './identity.util.ts';
import { redact, redactWithCount } from './redaction.util.ts';

const CHUNK_LIMIT = 32000;

export interface UnitRecord {
    readonly unitId: string;
    readonly relPath: string;
    readonly module: string;
    readonly contentSha: string;
    readonly fingerprint: string;
    readonly language: string;
    readonly parseStatus: 'ok' | 'partial' | 'skipped' | 'error';
    readonly parseError: string | null;
}

export interface ParsedUnit {
    readonly unit: UnitRecord;
    readonly content: string;
    readonly symbols: readonly ParsedSymbol[];
}

/** Splits on line boundaries, so joining the chunks restores the text exactly. */
export function splitChunks(text: string, limit: number = CHUNK_LIMIT): string[] {
    const chunks: string[] = [''];
    for (let line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
        while (line.length > limit) {
            // Never cut a surrogate pair in half
            const cut = /[\uD800-\uDBFF]/.test(line[limit - 1]) ? limit - 1 : limit;
            chunks.push(line.slice(0, cut));
            line = line.slice(cut);
        }
        if (chunks[chunks.length - 1].length + line.length > limit) {
            chunks.push('');
        }
        chunks[chunks.length - 1] += line;
    }
    return chunks.length > 1 ? chunks.filter(Boolean) : chunks;
}

/** Persists one file's facts. Everything text-like passes the redaction gate first. */
export async function writeUnit(client: PoolClient, parsed: ParsedUnit): Promise<void> {
    const { unit } = parsed;
    await client.query(
        `INSERT INTO units(unit_id, rel_path, content_sha, fingerprint, language, parse_status, parse_error, module)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [unit.unitId, unit.relPath, unit.contentSha, unit.fingerprint, unit.language, unit.parseStatus,
            unit.parseError, unit.module]
    );
    if (parsed.symbols.length === 0) {
        return;
    }
    const redacted = redactWithCount(parsed.content);
    const lines = redacted.text.split('\n');
    for (const symbol of parsed.symbols) {
        const symbolId = sha256(unit.unitId, symbol.kind, symbol.name, symbol.nameLine, symbol.nameCol);
        const body = symbol.kind === 'file' ? redacted.text : lines.slice(symbol.startLine - 1, symbol.endLine).join('\n');
        await writeSymbol(client, { symbolId, unitId: unit.unitId, symbol });
        await writeChunks(client, symbolId, body);
        await writeEdges(client, symbolId, symbol);
    }
}

async function writeSymbol(
    client: PoolClient,
    args: { readonly symbolId: string; readonly unitId: string; readonly symbol: ParsedSymbol }
): Promise<void> {
    const { symbol } = args;
    const name = redact(symbol.name);
    const qualifiedName = redact(symbol.qualifiedName);
    const tokens = `${qualifiedName} ${name}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ');
    await client.query(
        `INSERT INTO symbols(symbol_id, unit_id, kind, name, qualified_name, signature,
                             name_line, name_col, start_line, end_line, search_tokens)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [args.symbolId, args.unitId, symbol.kind, name, qualifiedName, redact(symbol.signature),
            symbol.nameLine, symbol.nameCol, symbol.startLine, symbol.endLine, tokens.toLowerCase()]
    );
}

async function writeChunks(client: PoolClient, symbolId: string, body: string): Promise<void> {
    for (const [index, content] of splitChunks(body).entries()) {
        const chunkSha = sha256(content);
        const redactions = content.split('[REDACTED:').length - 1;
        await client.query(
            'INSERT INTO chunks(chunk_sha, content, redaction_count) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
            [chunkSha, content, redactions]
        );
        await client.query(
            'INSERT INTO symbol_chunks(symbol_id, chunk_index, chunk_sha) VALUES ($1, $2, $3)',
            [symbolId, index, chunkSha]
        );
    }
}

async function writeEdges(client: PoolClient, symbolId: string, symbol: ParsedSymbol): Promise<void> {
    await client.query(
        'INSERT INTO defs(symbol_id, key) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING',
        [symbolId, symbol.defs.map(redact)]
    );
    await client.query(
        `INSERT INTO links(symbol_id, key, kind, confidence, line)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::smallint[], $5::int[]) ON CONFLICT DO NOTHING`,
        [symbolId, symbol.links.map((link) => redact(link.key)), symbol.links.map((link) => link.kind),
            symbol.links.map((link) => link.confidence), symbol.links.map((link) => link.line)]
    );
}
