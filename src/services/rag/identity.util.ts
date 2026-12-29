import { createHash } from 'node:crypto';

/** Stable hash of an ordered list; JSON framing keeps ['ab','c'] distinct from ['a','bc']. */
export function sha256(...parts: readonly unknown[]): string {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** `<slug>_<8hex>`, safe inside the `^(rag|src)_[a-z0-9_]{1,59}$` identifiers. */
export function scopedId(label: string, identity: string): string {
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'repo';
    return `${slug}_${sha256(identity).slice(0, 8)}`;
}
