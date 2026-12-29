import { posix } from 'node:path';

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

// ponytail: a module is a directory holding a build manifest; declared-only modules without one are missed
export function detectModules(relPaths: readonly string[]): ModuleInfo[] {
    const found = new Map<string, string>();
    for (const relPath of relPaths) {
        const buildTool = MANIFESTS[posix.basename(relPath)];
        const directory = posix.dirname(relPath);
        if (buildTool && directory !== '.') {
            found.set(directory, buildTool);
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
