import type { Node } from 'web-tree-sitter';
import {
    clientFacts, configFacts, serverFacts, serviceName, sqlFacts, tableKey, topicFact, type Fact
} from './facts.util.ts';
import type { ModuleContext } from './module-key.util.ts';
import { children, fieldText } from './symbol.util.ts';

const MAPPINGS: Readonly<Record<string, string>> = {
    GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', PatchMapping: 'PATCH', DeleteMapping: 'DELETE',
    RequestMapping: 'ANY'
};

/** String values of the annotation argument called one of `names`; '' is the unnamed argument. */
function values(annotation: Node, names: readonly string[]): string[] {
    const list = annotation.childForFieldName('arguments');
    return (list ? children(list) : []).flatMap((argument) => {
        const named = argument.type === 'element_value_pair';
        if (!names.includes(named ? fieldText(argument, 'key') : '')) {
            return [];
        }
        const value = named ? argument.childForFieldName('value') : argument;
        const items = value?.type === 'element_value_array_initializer' ? children(value) : [value];
        return items.filter((item): item is Node => item?.type === 'string_literal').map((item) => item.text.slice(1, -1));
    });
}

function annotationsOf(node: Node | null | undefined): Node[] {
    const modifiers = node ? children(node).find((child) => child.type === 'modifiers') : undefined;
    return modifiers ? children(modifiers).filter((child) => child.type.endsWith('annotation')) : [];
}

export function findAnnotation(node: Node | null | undefined, name: string): Node | undefined {
    return annotationsOf(node).find((annotation) => fieldText(annotation, 'name') === name);
}

/** `@Value("${a.b:default}")` → `a.b`. */
export function valueKeys(annotation: Node): string[] {
    return values(annotation, ['', 'value']).flatMap(
        (text) => [...text.matchAll(/\$\{([^:}]+)/g)].map((match) => match[1]));
}

function join(prefix: string, path: string): string {
    return `/${prefix}/${path}`.replace(/\/+/g, '/');
}

/** First path of the type-level `@RequestMapping`. */
function typePrefix(type: Node): string {
    const base = findAnnotation(type, 'RequestMapping');
    return base ? values(base, ['', 'value', 'path'])[0] ?? '' : '';
}

/** Service a Feign interface calls, or null when the type is not a Feign client. */
function feignTarget(type: Node): string | null {
    const feign = findAnnotation(type, 'FeignClient');
    if (!feign) {
        return null;
    }
    const name = values(feign, ['', 'name', 'value'])[0];
    return name ? serviceName(name) : '*';
}

/** A mapping on a method: the Feign client calls the route, a controller exposes it. */
function mappingFacts(annotation: Node, context: ModuleContext): Fact[] {
    const method = annotation.parent?.parent;
    const type = method?.parent?.parent;
    const verb = MAPPINGS[fieldText(annotation, 'name')];
    if (method?.type !== 'method_declaration' || !verb || !type) {
        return [];
    }
    const prefix = typePrefix(type);
    const paths = values(annotation, ['', 'value', 'path']);
    const target = feignTarget(type);
    return (paths.length > 0 ? paths : ['']).flatMap((path) => target === null
        ? serverFacts(context, verb, join(prefix, path))
        : clientFacts(target, verb === 'ANY' ? 'GET' : verb, join(prefix, path)));
}

function annotationFacts(annotation: Node, context: ModuleContext): Fact[] {
    const name = fieldText(annotation, 'name');
    if (name === 'KafkaListener') {
        return values(annotation, ['topics']).map((topic) => topicFact(topic, 'CONSUMES_EVENT'));
    }
    if (name === 'Value') {
        return valueKeys(annotation).flatMap((key) => configFacts(context, key));
    }
    if (name === 'Table') {
        return values(annotation, ['name']).map(
            (table) => ({ key: tableKey(context, table), kind: 'READS_TABLE', confidence: 2 }));
    }
    return mappingFacts(annotation, context);
}

function invocationFacts(node: Node, context: ModuleContext): Fact[] {
    const method = fieldText(node, 'name');
    const list = node.childForFieldName('arguments');
    const first = list ? children(list)[0] : undefined;
    if (first?.type !== 'string_literal') {
        return [];
    }
    const text = first.text.slice(1, -1);
    if (method === 'send' && /kafka/i.test(fieldText(node, 'object'))) {
        return [topicFact(text, 'PRODUCES_EVENT')];
    }
    return method === 'getProperty' ? configFacts(context, text) : [];
}

export function springFacts(node: Node, context: ModuleContext): Fact[] {
    // `@PostMapping` without parentheses is a different node type
    if (node.type === 'annotation' || node.type === 'marker_annotation') {
        return annotationFacts(node, context);
    }
    if (node.type === 'method_invocation') {
        return invocationFacts(node, context);
    }
    return node.type === 'string_literal' ? sqlFacts(context, node.text.replace(/^"+|"+$/g, '')) : [];
}
