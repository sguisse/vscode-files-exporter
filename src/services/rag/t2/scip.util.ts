// The few fields of a SCIP index that the analysis needs, read from the protobuf wire format
export interface ScipOccurrence {
    /** 0-based line and column where the name starts. */
    readonly line: number;
    readonly column: number;
    readonly symbol: string;
    readonly definition: boolean;
    readonly imported: boolean;
}

export interface ScipDocument {
    readonly path: string;
    readonly occurrences: ScipOccurrence[];
}

const DEFINITION_ROLE = 1;
const IMPORT_ROLE = 2;
const VARINT = 0;
const FIXED64 = 1;
const BYTES = 2;
const FIXED32 = 5;

interface Field {
    readonly number: number;
    readonly value: number;
    readonly bytes: Uint8Array;
}

function varint(data: Uint8Array, at: number): [value: number, next: number] {
    let value = 0;
    for (let shift = 0, index = at; index < data.length; shift += 7, index += 1) {
        value += (data[index] & 0x7f) * 2 ** shift;
        if (data[index] < 0x80) {
            return [value, index + 1];
        }
    }
    throw new Error('Truncated SCIP index.');
}

function readField(data: Uint8Array, at: number): [field: Field, next: number] {
    const [tag, start] = varint(data, at);
    const wire = tag % 8;
    const number = Math.floor(tag / 8);
    const empty = data.subarray(0, 0);
    if (wire === VARINT) {
        const [value, next] = varint(data, start);
        return [{ number, value, bytes: empty }, next];
    }
    if (wire === BYTES) {
        const [length, from] = varint(data, start);
        return [{ number, value: 0, bytes: data.subarray(from, from + length) }, from + length];
    }
    if (wire === FIXED64 || wire === FIXED32) {
        return [{ number, value: 0, bytes: empty }, start + (wire === FIXED64 ? 8 : 4)];
    }
    throw new Error('Unsupported SCIP index.');
}

function* fields(data: Uint8Array): Generator<Field> {
    for (let at = 0; at < data.length;) {
        const [field, next] = readField(data, at);
        if (next > data.length) {
            throw new Error('Truncated SCIP index.');
        }
        yield field;
        at = next;
    }
}

function packed(data: Uint8Array): number[] {
    const values: number[] = [];
    for (let at = 0; at < data.length;) {
        const [value, next] = varint(data, at);
        values.push(value);
        at = next;
    }
    return values;
}

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8');

function occurrence(data: Uint8Array): ScipOccurrence {
    const found = new Map([...fields(data)].map((field) => [field.number, field]));
    const range = packed(found.get(1)?.bytes ?? data.subarray(0, 0));
    const roles = found.get(3)?.value ?? 0;
    return {
        line: range[0] ?? 0, column: range[1] ?? 0, symbol: text(found.get(2)?.bytes ?? data.subarray(0, 0)),
        definition: (roles & DEFINITION_ROLE) !== 0, imported: (roles & IMPORT_ROLE) !== 0
    };
}

function document(data: Uint8Array): ScipDocument {
    let path = '';
    const occurrences: ScipOccurrence[] = [];
    for (const field of fields(data)) {
        if (field.number === 1) {
            path = text(field.bytes);
        } else if (field.number === 2) {
            occurrences.push(occurrence(field.bytes));
        }
    }
    return { path, occurrences };
}

/** `Index.documents`, field 2. */
export function parseScipIndex(data: Uint8Array): ScipDocument[] {
    return [...fields(data)].filter((field) => field.number === 2).map((field) => document(field.bytes));
}
