/**
 * Lightweight, zero-dependency YAML subset parser and serializer for AI Chat
 * configuration files (nested mappings, sequences, scalars, and literal/folded
 * block scalars such as `|-` and `|`).
 */

function countIndent(line: string): number {
    let count = 0;
    while (count < line.length && line[count] === ' ') {
        count++;
    }
    return count;
}

function skipIgnored(lines: string[], startIndex: number): number {
    let idx = startIndex;
    while (idx < lines.length) {
        const trimmed = lines[idx].trim();
        if (trimmed === '' || trimmed.startsWith('#')) {
            idx++;
            continue;
        }
        break;
    }
    return idx;
}

function stripInlineComment(raw: string): string {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (ch === "'" && !inDouble) {
            if (inSingle && raw[i + 1] === "'") {
                i++;
                continue;
            }
            inSingle = !inSingle;
        } else if (ch === '"' && !inSingle) {
            if (inDouble && i > 0 && raw[i - 1] === '\\') {
                continue;
            }
            inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(raw[i - 1]))) {
            return raw.slice(0, i).trimEnd();
        }
    }
    return raw.trimEnd();
}

function splitKeyValue(text: string): { key: string; rawValue: string } | null {
    if (!text) {
        return null;
    }
    if (text[0] === '"' || text[0] === "'") {
        const quote = text[0];
        let i = 1;
        while (i < text.length) {
            if (quote === "'" && text[i] === "'") {
                if (text[i + 1] === "'") {
                    i += 2;
                    continue;
                }
                break;
            }
            if (quote === '"' && text[i] === '"' && text[i - 1] !== '\\') {
                break;
            }
            i++;
        }
        if (i >= text.length || text[i + 1] !== ':') {
            return null;
        }
        const afterColon = text[i + 2];
        if (afterColon !== undefined && afterColon !== ' ' && afterColon !== '\t') {
            return null;
        }
        const key = String(parseScalar(text.slice(0, i + 1)));
        const rawValue = stripInlineComment(text.slice(i + 2).trimStart());
        return { key, rawValue };
    }

    const match = text.match(/^([A-Za-z0-9_.-]+):(?:\s+(.*)|\s*)$/);
    if (!match) {
        return null;
    }
    return {
        key: match[1],
        rawValue: stripInlineComment(match[2] ?? '')
    };
}

function parseScalar(raw: string): unknown {
    const value = stripInlineComment(raw).trim();
    if (value === '' || value === 'null' || value === '~') {
        return null;
    }
    if (value === 'true') {
        return true;
    }
    if (value === 'false') {
        return false;
    }
    if (value === '[]') {
        return [];
    }
    if (value === '{}') {
        return {};
    }
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
        try {
            return JSON.parse(value);
        } catch {
            return value.slice(1, -1);
        }
    }
    if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
        return value.slice(1, -1).replace(/''/g, "'");
    }
    if (/^-?\d+(?:\.\d+)?$/.test(value)) {
        return Number(value);
    }
    return value;
}

function isBlockScalarIndicator(rawValue: string): boolean {
    return /^[|>][+-]?$/.test(rawValue.trim());
}

function parseBlockScalar(
    lines: string[],
    startIndex: number,
    parentIndent: number,
    indicatorRaw: string
): { value: string; nextIndex: number } {
    const indicator = indicatorRaw.trim();
    const folded = indicator.startsWith('>');
    const chomp = indicator.endsWith('-') ? 'strip' : (indicator.endsWith('+') ? 'keep' : 'clip');

    let idx = startIndex;
    let leadingBlanks = 0;
    while (idx < lines.length && lines[idx].trim() === '') {
        leadingBlanks++;
        idx++;
    }

    if (idx >= lines.length || countIndent(lines[idx]) <= parentIndent) {
        return { value: chomp === 'keep' ? '\n'.repeat(leadingBlanks) : '', nextIndex: idx };
    }

    const blockIndent = countIndent(lines[idx]);
    const collected: string[] = [];
    for (let b = 0; b < leadingBlanks; b++) {
        collected.push('');
    }

    while (idx < lines.length) {
        const line = lines[idx];
        if (line.trim() === '') {
            collected.push('');
            idx++;
            continue;
        }
        const indent = countIndent(line);
        if (indent < blockIndent) {
            break;
        }
        collected.push(line.slice(blockIndent));
        idx++;
    }

    let trailingBlanks = 0;
    while (collected.length > 0 && collected[collected.length - 1] === '') {
        collected.pop();
        trailingBlanks++;
    }

    let body = '';
    if (folded) {
        const out: string[] = [];
        for (let i = 0; i < collected.length; i++) {
            const current = collected[i];
            if (current === '') {
                out.push('\n');
            } else if (out.length === 0 || out[out.length - 1] === '\n') {
                out.push(current);
            } else {
                out.push(' ' + current);
            }
        }
        body = out.join('');
    } else {
        body = collected.join('\n');
    }

    if (chomp === 'strip') {
        return { value: body, nextIndex: idx };
    }
    if (chomp === 'keep') {
        return { value: body + '\n'.repeat(trailingBlanks + 1), nextIndex: idx };
    }
    return { value: body.length > 0 ? `${body}\n` : '', nextIndex: idx };
}

function parseMappingValue(
    rawValue: string,
    lines: string[],
    currentLineIndex: number,
    entryIndent: number
): { value: unknown; nextIndex: number } {
    if (isBlockScalarIndicator(rawValue)) {
        return parseBlockScalar(lines, currentLineIndex + 1, entryIndent, rawValue);
    }
    if (rawValue !== '') {
        return { value: parseScalar(rawValue), nextIndex: currentLineIndex + 1 };
    }
    const nextIdx = skipIgnored(lines, currentLineIndex + 1);
    if (nextIdx >= lines.length) {
        return { value: null, nextIndex: nextIdx };
    }
    const nextIndent = countIndent(lines[nextIdx]);
    if (nextIndent > entryIndent || (nextIndent === entryIndent && (lines[nextIdx].trim() === '-' || lines[nextIdx].trim().startsWith('- ')))) {
        return parseBlock(lines, nextIdx, nextIndent);
    }
    return { value: null, nextIndex: nextIdx };
}

function parseMappingInto(
    target: Record<string, unknown>,
    lines: string[],
    startIndex: number,
    mapIndent: number
): number {
    let idx = startIndex;
    while (idx < lines.length) {
        idx = skipIgnored(lines, idx);
        if (idx >= lines.length) {
            break;
        }
        const indent = countIndent(lines[idx]);
        if (indent !== mapIndent) {
            break;
        }
        const trimmed = lines[idx].slice(indent);
        if (trimmed === '-' || trimmed.startsWith('- ')) {
            break;
        }
        const kv = splitKeyValue(trimmed);
        if (!kv) {
            idx++;
            continue;
        }
        const parsed = parseMappingValue(kv.rawValue, lines, idx, mapIndent);
        target[kv.key] = parsed.value;
        idx = parsed.nextIndex;
    }
    return idx;
}

function parseSequence(lines: string[], startIndex: number, seqIndent: number): { value: unknown[]; nextIndex: number } {
    const list: unknown[] = [];
    let idx = startIndex;
    while (idx < lines.length) {
        idx = skipIgnored(lines, idx);
        if (idx >= lines.length) {
            break;
        }
        const indent = countIndent(lines[idx]);
        if (indent !== seqIndent) {
            break;
        }
        const trimmed = lines[idx].slice(indent);
        if (trimmed !== '-' && !trimmed.startsWith('- ')) {
            break;
        }
        const afterDash = trimmed.slice(1);
        const spaceMatch = afterDash.match(/^(\s+)/);
        const itemIndent = indent + 1 + (spaceMatch ? spaceMatch[1].length : 1);
        const rest = afterDash.trimStart();

        if (rest === '') {
            const nextIdx = skipIgnored(lines, idx + 1);
            if (nextIdx < lines.length && countIndent(lines[nextIdx]) > seqIndent) {
                const child = parseBlock(lines, nextIdx, countIndent(lines[nextIdx]));
                list.push(child.value);
                idx = child.nextIndex;
            } else {
                list.push(null);
                idx = nextIdx;
            }
            continue;
        }

        if (isBlockScalarIndicator(rest)) {
            const block = parseBlockScalar(lines, idx + 1, seqIndent, rest);
            list.push(block.value);
            idx = block.nextIndex;
            continue;
        }

        const kv = splitKeyValue(rest);
        if (kv) {
            const obj: Record<string, unknown> = {};
            const firstVal = parseMappingValue(kv.rawValue, lines, idx, itemIndent);
            obj[kv.key] = firstVal.value;
            idx = parseMappingInto(obj, lines, firstVal.nextIndex, itemIndent);
            list.push(obj);
            continue;
        }

        list.push(parseScalar(rest));
        idx++;
    }
    return { value: list, nextIndex: idx };
}

function parseBlock(lines: string[], startIndex: number, minIndent: number): { value: unknown; nextIndex: number } {
    const idx = skipIgnored(lines, startIndex);
    if (idx >= lines.length) {
        return { value: null, nextIndex: idx };
    }
    const indent = countIndent(lines[idx]);
    if (indent < minIndent) {
        return { value: null, nextIndex: idx };
    }
    const trimmed = lines[idx].slice(indent);
    if (trimmed === '-' || trimmed.startsWith('- ')) {
        return parseSequence(lines, idx, indent);
    }
    const obj: Record<string, unknown> = {};
    const nextIndex = parseMappingInto(obj, lines, idx, indent);
    return { value: obj, nextIndex };
}

export function parseSimpleYaml<T = Record<string, unknown>>(rawText: string): T {
    const normalized = String(rawText || '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    const result = parseBlock(lines, 0, 0);
    return (result.value ?? {}) as T;
}

function serializeScalar(value: unknown, indentSpaces: number): string {
    if (value === null || value === undefined) {
        return 'null';
    }
    if (typeof value === 'boolean' || typeof value === 'number') {
        return String(value);
    }
    const text = String(value);
    // A block scalar takes its indent from the first line, so an indented first line must stay quoted.
    if (text.includes('\n') && !/^\n*[ \t]/.test(text)) {
        const prefix = ' '.repeat(indentSpaces + 2);
        const body = text
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
            .join('\n');
        return `|-\n${body}`;
    }
    return JSON.stringify(text);
}

function serializeNode(value: unknown, indentSpaces: number): string[] {
    const pad = ' '.repeat(indentSpaces);
    if (Array.isArray(value)) {
        if (value.length === 0) {
            return [`${pad}[]`];
        }
        const out: string[] = [];
        for (const item of value) {
            if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
                const entries = Object.entries(item as Record<string, unknown>).filter(([, v]) => v !== undefined);
                if (entries.length === 0) {
                    out.push(`${pad}- {}`);
                    continue;
                }
                entries.forEach(([key, val], idx) => {
                    const lead = idx === 0 ? `${pad}- ` : `${pad}  `;
                    const childIndent = indentSpaces + 2;
                    if (val !== null && typeof val === 'object') {
                        if (Array.isArray(val) && val.length === 0) {
                            out.push(`${lead}${key}: []`);
                        } else {
                            out.push(`${lead}${key}:`);
                            out.push(...serializeNode(val, childIndent + 2));
                        }
                    } else {
                        out.push(`${lead}${key}: ${serializeScalar(val, childIndent)}`);
                    }
                });
            } else if (Array.isArray(item)) {
                out.push(`${pad}-`);
                out.push(...serializeNode(item, indentSpaces + 2));
            } else {
                out.push(`${pad}- ${serializeScalar(item, indentSpaces + 2)}`);
            }
        }
        return out;
    }

    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
        if (entries.length === 0) {
            return [`${pad}{}`];
        }
        const out: string[] = [];
        for (const [key, val] of entries) {
            if (val !== null && typeof val === 'object') {
                if (Array.isArray(val) && val.length === 0) {
                    out.push(`${pad}${key}: []`);
                } else {
                    out.push(`${pad}${key}:`);
                    out.push(...serializeNode(val, indentSpaces + 2));
                }
            } else {
                out.push(`${pad}${key}: ${serializeScalar(val, indentSpaces)}`);
            }
        }
        return out;
    }

    return [`${pad}${serializeScalar(value, indentSpaces)}`];
}

export function stringifySimpleYaml(value: unknown): string {
    return `${serializeNode(value, 0).join('\n')}\n`;
}
