import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import * as z from 'zod';

export const RULES_FILE = '.rag/arch-rules.yaml';
const MAX_BYTES = 64 * 1024;

const glob = z.string().min(1).max(200);
const selector = z.strictObject({
    source: glob.optional(),
    path: glob.optional(),
    name: glob.optional(),
    kind: z.array(z.string().max(40)).min(1).max(10).optional()
});
const rule = z.strictObject({
    id: z.string().regex(/^[\w-]{1,60}$/),
    description: z.string().max(300).optional(),
    from: selector,
    mustNotDependOn: selector.optional(),
    mustNotUse: z.array(z.string().regex(/^[A-Z_]{1,40}$/)).min(1).max(20).optional(),
    mustBeTested: z.literal(true).optional()
}).refine(
    (item) => [item.mustNotDependOn, item.mustNotUse, item.mustBeTested].filter(Boolean).length === 1,
    'Give exactly one of mustNotDependOn, mustNotUse or mustBeTested'
);
const document = z.strictObject({ rules: z.array(rule).max(50) });

export type Selector = z.infer<typeof selector>;
export type ArchRule = z.infer<typeof rule>;

/** Rules of one source. A rule file is untrusted data: anything unexpected is refused as a whole. */
export function parseRules(text: string): ArchRule[] {
    const result = document.safeParse(parse(text, { maxAliasCount: 20 }));
    if (!result.success) {
        const issue = result.error.issues[0];
        throw new Error(`Invalid ${RULES_FILE} at "${issue.path.join('.')}": ${issue.message}`);
    }
    return result.data.rules;
}

export async function readRules(root: string): Promise<ArchRule[]> {
    const file = join(root, RULES_FILE);
    const stats = await lstat(file).catch(() => null);
    if (!stats) {
        return [];
    }
    if (!stats.isFile() || stats.size > MAX_BYTES) {
        throw new Error(`${RULES_FILE} must be a regular file under ${MAX_BYTES / 1024} KB.`);
    }
    return parseRules(await readFile(file, 'utf8'));
}
