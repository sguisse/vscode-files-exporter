import { lstat, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

const MANIFESTS: Readonly<Record<string, string>> = {
    'pom.xml': 'maven',
    'build.gradle': 'gradle',
    'build.gradle.kts': 'gradle',
    'package.json': 'npm',
    'pyproject.toml': 'python'
};

export interface ModuleInfo {
    /** Directory of the module, which also identifies it. */
    readonly path: string;
    readonly buildTool: string;
}

/** A workspace file larger than this is not a real one, and every pattern below is bounded by it. */
const MAX_DECLARATION_BYTES = 100_000;

/**
 * Modules named by workspace files at the source root. Only regular files are read, never links.
 * npm and pnpm packages need no entry here: each has a `package.json`.
 */
export async function declaredModules(root: string): Promise<ModuleInfo[]> {
    const [gradle, kotlin, tsconfig] = (await Promise.all(
        ['settings.gradle', 'settings.gradle.kts', 'tsconfig.json'].map((name) => readDeclaration(join(root, name)))
    )).map(withoutComments);
    return [
        ...gradleIncludes(`${gradle}\n${kotlin}`).map((path) => ({ path, buildTool: 'gradle' })),
        ...tsReferences(tsconfig).map((path) => ({ path, buildTool: 'typescript' }))
    ];
}

async function readDeclaration(path: string): Promise<string> {
    const stats = await lstat(path).catch(() => null);
    return stats?.isFile() && stats.size <= MAX_DECLARATION_BYTES ? readFile(path, 'utf8').catch(() => '') : '';
}

/** Strings are matched first, so a `/*` inside `"@/*"` starts no comment. */
function withoutComments(text: string): string {
    return text.replace(
        /("[^"\n]{0,500}"|'[^'\n]{0,500}')|\/\/[^\n]{0,100000}|\/\*[\s\S]{0,100000}?(?:\*\/|$)/g,
        (_, literal: string | undefined) => literal ?? ' '
    );
}

// ponytail: reads literal `include` lists only; computed names and a moved `projectDir` are missed
function gradleIncludes(text: string): string[] {
    const statements = text.matchAll(/\binclude\b[\s(]{0,200}((?:["'][^"'\n]{1,200}["'][\s,]{0,200}){1,500})/g);
    return [...statements].flatMap(([, names]) =>
        [...names.matchAll(/["']([^"'\n]{1,200})["']/g)].map(([, name]) => name.replace(/^:/, '').replaceAll(':', '/')));
}

/** The folder of each project reference, which may name a folder or a `tsconfig` file in it. */
function tsReferences(text: string): string[] {
    const block = /"references"\s{0,100}:\s{0,100}\[([^[\]]{0,10000})\]/.exec(text)?.[1] ?? '';
    return [...block.matchAll(/"path"\s{0,100}:\s{0,100}"([^"\n]{1,500})"/g)].map(([, path]) => {
        const folder = path.endsWith('.json') ? posix.dirname(path) : path;
        return posix.normalize(folder).replace(/\/$/, '');
    });
}

function foldersOf(relPaths: readonly string[]): ReadonlySet<string> {
    const folders = new Set<string>();
    for (const relPath of relPaths) {
        for (let end = relPath.indexOf('/'); end > 0; end = relPath.indexOf('/', end + 1)) {
            folders.add(relPath.slice(0, end));
        }
    }
    return folders;
}

/** A folder is a module when it holds a build manifest or a workspace file names it. */
export function detectModules(relPaths: readonly string[], declared: readonly ModuleInfo[] = []): ModuleInfo[] {
    const found = new Map<string, string>();
    for (const relPath of relPaths) {
        const buildTool = MANIFESTS[posix.basename(relPath)];
        const directory = posix.dirname(relPath);
        if (buildTool && directory !== '.') {
            found.set(directory, buildTool);
        }
    }
    const folders = foldersOf(relPaths);
    for (const { path, buildTool } of declared) {
        if (folders.has(path) && !found.has(path)) {
            found.set(path, buildTool);
        }
    }
    return [...found].map(([path, buildTool]) => ({ path, buildTool }));
}

/** The deepest module containing the file, or '' for the source root. */
export function moduleOf(modules: readonly ModuleInfo[], relPath: string): string {
    return modules.reduce(
        (best, module) => relPath.startsWith(`${module.path}/`) && module.path.length > best.length ? module.path : best,
        ''
    );
}

export interface PythonLayout {
    readonly localRoots: ReadonlySet<string>;
    moduleName(relPath: string): { readonly module: string; readonly packaged: boolean };
}

/** Dotted module names: from the outermost package, else from the source root without `src/`. */
export function pythonLayout(relPaths: readonly string[]): PythonLayout {
    const python = relPaths.filter((relPath) => relPath.endsWith('.py'));
    const packages = new Set(python.filter((path) => posix.basename(path) === '__init__.py').map((path) => posix.dirname(path)));
    const moduleName = (relPath: string): { module: string; packaged: boolean } => {
        let top = posix.dirname(relPath);
        const packaged = packages.has(top);
        while (packaged && packages.has(posix.dirname(top)) && posix.dirname(top) !== top) {
            top = posix.dirname(top);
        }
        const root = posix.dirname(top);
        const trimmed = packaged && root !== '.' ? relPath.slice(root.length + 1) : relPath.replace(/^src\//, '');
        const module = trimmed.replace(/\.py$/, '').replace(/(^|\/)__init__$/, '').replaceAll('/', '.');
        return { module, packaged };
    };
    const localRoots = new Set(python.map((path) => moduleName(path).module.split('.')[0]));
    return { localRoots, moduleName };
}
