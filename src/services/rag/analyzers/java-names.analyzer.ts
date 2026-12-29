import type { Node } from 'web-tree-sitter';
import { children } from './symbol.util.ts';

const JAVA_LANG = new Set(('String Object Integer Long Short Byte Double Float Boolean Character Number Math System '
    + 'Thread Runnable Exception RuntimeException Error Throwable Class Iterable Comparable StringBuilder Void '
    + 'Override Deprecated IllegalArgumentException IllegalStateException').split(' '));

export interface JavaNames {
    readonly packageName: string;
    /** Simple name to fully qualified name, from single-type imports and types declared in the file. */
    readonly types: Map<string, string>;
    /** Statically imported member name to the fully qualified class that declares it. */
    readonly statics: Map<string, string>;
}

export function qualify(packageName: string, name: string): string {
    return packageName ? `${packageName}.${name}` : name;
}

export function collectJavaNames(root: Node): JavaNames {
    const declared = children(root).find((child) => child.type === 'package_declaration');
    const names: JavaNames = { packageName: declared ? children(declared)[0].text : '', types: new Map(), statics: new Map() };
    for (const node of children(root).filter((child) => child.type === 'import_declaration')) {
        addImport(node, names);
    }
    return names;
}

// ponytail: wildcard imports are not resolved; their names fall back to the current package
function addImport(node: Node, names: JavaNames): void {
    if (children(node).some((child) => child.type === 'asterisk')) {
        return;
    }
    const path = children(node)[0].text;
    const dot = path.lastIndexOf('.');
    if (node.children.some((child) => child?.type === 'static')) {
        names.statics.set(path.slice(dot + 1), path.slice(0, dot));
    } else {
        names.types.set(path.slice(dot + 1), path);
    }
}

/** Fully qualified name of a type written in source, or null for primitives and `java.lang`. */
export function resolveTypeName(written: string, names: JavaNames): string | null {
    const name = written.replace(/<.*$/s, '').replace(/\[\]|\.\.\./g, '').trim();
    const head = name.split('.')[0];
    if (!/^[A-Za-z_]/.test(head) || /^(void|int|long|short|byte|double|float|boolean|char|var)$/.test(name)) {
        return null;
    }
    const known = names.types.get(head);
    if (known) {
        return known + name.slice(head.length);
    }
    if (/^[a-z]/.test(head)) {
        return name.includes('.') ? name : null;
    }
    return JAVA_LANG.has(head) ? null : qualify(names.packageName, name);
}
