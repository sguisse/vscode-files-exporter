import type { Node } from 'web-tree-sitter';
import { clientFacts, configFacts, serverFacts, sqlFacts, topicFact, type Fact } from './facts.util.ts';
import type { ModuleContext } from './module-key.util.ts';
import { children, fieldText } from './symbol.util.ts';

const SERVER_RECEIVER = /^(app|router|server|fastify)$|Router$/;
const CLIENT_RECEIVER = /^(axios|api|http|client)$|(Api|Http|Client)$/i;
const VERB = /^(get|post|put|patch|delete|all)$/;

/** Value of a string or template literal, with `${…}` kept as written. */
export function literal(node: Node | null | undefined): string | null {
    return node?.type === 'string' || node?.type === 'template_string' ? node.text.slice(1, -1) : null;
}

function argumentsOf(call: Node): Node[] {
    const list = call.childForFieldName('arguments');
    return list ? children(list) : [];
}

/** `{ name: value }` of an object literal. */
function property(node: Node | undefined, name: string): Node | null {
    const pair = node?.type === 'object'
        ? children(node).find((child) => fieldText(child, 'key') === name)
        : undefined;
    return pair?.childForFieldName('value') ?? null;
}

function callee(call: Node): { readonly receiver: string; readonly method: string } {
    const target = call.childForFieldName('function');
    return target?.type === 'member_expression'
        ? { receiver: fieldText(target, 'object'), method: fieldText(target, 'property') }
        : { receiver: '', method: target?.text ?? '' };
}

export interface Route {
    readonly method: string;
    readonly path: string;
    /** Handler references passed to the registration. */
    readonly handlers: Node[];
}

/** `app.get('/x', handler)` and friends. */
export function expressRoute(node: Node): Route | null {
    if (node.type !== 'call_expression') {
        return null;
    }
    const { receiver, method } = callee(node);
    const [first, ...handlers] = argumentsOf(node);
    const path = literal(first);
    if (!VERB.test(method) || !SERVER_RECEIVER.test(receiver) || !path?.startsWith('/') || handlers.length === 0) {
        return null;
    }
    return { method: method === 'all' ? 'ANY' : method.toUpperCase(), path, handlers };
}

function httpCall(call: Node): Fact[] {
    const { receiver, method } = callee(call);
    const [url, options] = argumentsOf(call);
    const path = literal(url);
    if (path === null) {
        return [];
    }
    if (method === 'fetch') {
        const verb = literal(property(options, 'method')) ?? 'GET';
        return clientFacts('*', verb.toUpperCase(), path);
    }
    const isClient = VERB.test(method) && method !== 'all' && CLIENT_RECEIVER.test(receiver);
    return isClient ? clientFacts('*', method.toUpperCase(), path) : [];
}

/** kafkajs `producer.send({ topic })` and `consumer.subscribe({ topic | topics })`. */
function kafkaCall(call: Node): Fact[] {
    const { method } = callee(call);
    if (method !== 'send' && method !== 'subscribe') {
        return [];
    }
    const [options] = argumentsOf(call);
    const topics = property(options, 'topics');
    const names = [literal(property(options, 'topic')), ...(topics ? children(topics).map(literal) : [])];
    const kind = method === 'send' ? 'PRODUCES_EVENT' : 'CONSUMES_EVENT';
    return names.filter((name): name is string => name !== null).map((name) => topicFact(name, kind));
}

export function webFacts(node: Node, context: ModuleContext): Fact[] {
    if (node.type === 'call_expression') {
        return [...httpCall(node), ...kafkaCall(node)];
    }
    if (node.type === 'member_expression') {
        const env = /^process\.env\.(\w+)$/.exec(node.text)?.[1];
        return env ? configFacts(context, env) : [];
    }
    return sqlFacts(context, literal(node) ?? '');
}

function decorators(node: Node): Array<{ name: string; argument: string }> {
    const found: Node[] = children(node).filter((child) => child.type === 'decorator');
    for (let sibling = node.previousNamedSibling; sibling?.type === 'decorator'; sibling = sibling.previousNamedSibling) {
        found.push(sibling);
    }
    if (node.parent?.type === 'export_statement') {
        found.push(...children(node.parent).filter((child) => child.type === 'decorator'));
    }
    return found.map((decorator) => {
        const call = children(decorator)[0];
        const isCall = call?.type === 'call_expression';
        return {
            name: isCall ? fieldText(call, 'function') : call?.text ?? '',
            argument: isCall ? literal(argumentsOf(call)[0]) ?? '' : ''
        };
    });
}

/** NestJS `@Controller` + `@Get` on methods, and Next.js app-router `route.ts` exports. */
export function declaredRouteFacts(node: Node, name: string, context: ModuleContext): Fact[] {
    const next = /(?:^|\/)app((?:\/[^/]+)*)\/route\.[cm]?[jt]sx?$/.exec(context.relPath);
    if (next && VERB.test(name.toLowerCase()) && name === name.toUpperCase()) {
        return serverFacts(context, name, next[1] || '/');
    }
    const controller = node.type === 'method_definition' ? node.parent?.parent : null;
    const prefix = controller && decorators(controller).find((item) => item.name === 'Controller');
    if (!prefix) {
        return [];
    }
    return decorators(node).filter((item) => VERB.test(item.name.toLowerCase())).flatMap((item) => {
        const path = [prefix.argument, item.argument].filter(Boolean).join('/').replace(/\/+/g, '/');
        return serverFacts(context, item.name.toUpperCase(), path);
    });
}
