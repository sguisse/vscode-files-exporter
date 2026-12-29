import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

const MAX_REPORT_BYTES = 20 * 1024 * 1024;

interface FileCoverage {
    /** Path relative to the source root, or a trailing part of it when `suffix` is true. */
    readonly file: string;
    readonly suffix: boolean;
    readonly covered: ReadonlySet<number>;
    readonly reportedAt: number;
}

export type CoverageStatus = 'covered' | 'uncovered' | 'outdated' | 'unknown';

interface Report {
    readonly root: string;
    /** Module directory the report belongs to, or ''. */
    readonly base: string;
    readonly text: string;
    readonly reportedAt: number;
}

function localPath(report: Report, written: string): string {
    const path = isAbsolute(written) ? relative(report.root, written) : join(report.base, written);
    return path.split(sep).join('/');
}

function parseLcov(report: Report): FileCoverage[] {
    return report.text.split('end_of_record').flatMap((record) => {
        const written = /^SF:(.+)$/m.exec(record)?.[1].trim();
        if (!written) {
            return [];
        }
        const covered = [...record.matchAll(/^DA:(\d+),([1-9]\d*)/gm)].map((match) => Number(match[1]));
        const file = localPath(report, written);
        return [{ file, suffix: false, covered: new Set(covered), reportedAt: report.reportedAt }];
    });
}

/** `coverage.py` JSON. */
function parseCoveragePy(report: Report): FileCoverage[] {
    const files = (JSON.parse(report.text) as { files?: Record<string, { executed_lines?: number[] }> }).files ?? {};
    return Object.entries(files).map(([written, data]) => ({
        file: localPath(report, written), suffix: false,
        covered: new Set(data.executed_lines ?? []), reportedAt: report.reportedAt
    }));
}

/** Text of each `<tag name="…">…</tag>` element, found by splitting so that unclosed tags stay linear. */
function elements(text: string, tag: string): Array<[name: string, body: string]> {
    return text.split(`</${tag}>`).slice(0, -1).flatMap((part): Array<[string, string]> => {
        const start = part.lastIndexOf(`<${tag} name="`);
        if (start < 0) {
            return [];
        }
        const open = start + tag.length + 8;
        return [[part.slice(open, part.indexOf('"', open)), part.slice(open)]];
    });
}

/** JaCoCo XML names files by package, so they are matched by the end of their path. */
function parseJacoco(report: Report): FileCoverage[] {
    return elements(report.text, 'package').flatMap(([pkg, body]) => elements(body, 'sourcefile').map(([name, lines]) => ({
        file: `${pkg}/${name}`,
        suffix: true,
        covered: new Set([...lines.matchAll(/<line nr="(\d+)"[^>]*?\bci="[1-9]\d*"/g)].map((match) => Number(match[1]))),
        reportedAt: report.reportedAt
    })));
}

const REPORTS: ReadonlyArray<readonly [path: string, parse: (report: Report) => FileCoverage[]]> = [
    ['coverage/lcov.info', parseLcov],
    ['lcov.info', parseLcov],
    ['coverage.json', parseCoveragePy],
    ['target/site/jacoco/jacoco.xml', parseJacoco],
    ['build/reports/jacoco/test/jacocoTestReport.xml', parseJacoco]
];

/** Reads the coverage reports already present in a source. Nothing is run or stored. */
export async function loadCoverage(root: string, modules: readonly string[]): Promise<FileCoverage[]> {
    const found: FileCoverage[] = [];
    for (const base of ['', ...modules]) {
        for (const [path, parse] of REPORTS) {
            const file = join(root, base, path);
            const stats = await lstat(file).catch(() => null);
            if (!stats?.isFile() || stats.size > MAX_REPORT_BYTES) {
                continue;
            }
            const report = { root, base, text: await readFile(file, 'utf8'), reportedAt: stats.mtimeMs };
            try {
                found.push(...parse(report));
            } catch {
                // A malformed report leaves its files 'unknown'
            }
        }
    }
    return found;
}

export async function coverageStatus(
    coverage: readonly FileCoverage[],
    symbol: { readonly rootPath: string; readonly relPath: string; readonly startLine: number; readonly endLine: number }
): Promise<CoverageStatus> {
    const entry = coverage.find((item) => item.suffix
        ? symbol.relPath.endsWith(`/${item.file}`)
        : item.file === symbol.relPath);
    if (!entry) {
        return 'unknown';
    }
    const stats = await lstat(join(symbol.rootPath, symbol.relPath)).catch(() => null);
    if (!stats || stats.mtimeMs > entry.reportedAt + 1000) {
        return 'outdated';
    }
    // The declaration line runs when the module loads, so only the body counts
    const first = Math.min(symbol.startLine + 1, symbol.endLine);
    const hit = [...entry.covered].some((line) => line >= first && line <= symbol.endLine);
    return hit ? 'covered' : 'uncovered';
}
