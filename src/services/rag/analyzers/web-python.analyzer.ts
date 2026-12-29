import type { Node } from 'web-tree-sitter';
import { clientFacts, configFacts, serverFacts, sqlFacts, tableKey, topicFact, type Fact } from './facts.util.ts';
import type { ModuleContext } from './module-key.util.ts';
import { children, fieldText } from './symbol.util.ts';

const VERB = /^(get|post|put|patch|delete)$/;

/** Value of a string literal, with `{…}` placeholders kept as written. */
export function pythonLiteral(node: Node | null | undefined): string | null {
    return node?.type === 'string' ? node.text.replace(/^[a-zA-Z]*("""|'''|"|')|("""|'''|"|')$/g, '') : null;
}

function argumentsOf(call: Node): Node[] {
    const list = call.childForFieldName('arguments');
    return list ? children(list) : [];
}

function keyword(args: readonly Node[], name: string): Node | null {
    return args.find((arg) => fieldText(arg, 'name') === name)?.childForFieldName('value') ?? null;
}

/** FastAPI `@app.get("/x")` and Flask `@app.route("/x", methods=[...])`. */
export function decoratorFacts(decorator: Node, context: ModuleContext): Fact[] {
    const call = children(decorator)[0];
    const target = call?.type === 'call' ? call.childForFieldName('function') : null;
    if (target?.type !== 'attribute') {
        return [];
    }
    const method = fieldText(target, 'attribute');
    const args = argumentsOf(call);
    const path = pythonLiteral(args[0]);
    if (!path?.startsWith('/')) {
        return [];
    }
    if (VERB.test(method)) {
        return serverFacts(context, method.toUpperCase(), path);
    }
    if (method !== 'route') {
        return [];
    }
    const list = keyword(args, 'methods');
    const methods = list ? children(list).map((item) => pythonLiteral(item)?.toUpperCase() ?? '') : ['GET'];
    return methods.flatMap((name) => serverFacts(context, name, path));
}

/** Django `path("orders/", view)` inside `urls.py`. */
export function djangoRoute(node: Node, context: ModuleContext): { path: string; handler: Node } | null {
    if (node.type !== 'call' || !context.relPath.endsWith('urls.py') || !/^(re_)?path$/.test(fieldText(node, 'function'))) {
        return null;
    }
    const [first, handler] = argumentsOf(node);
    const path = pythonLiteral(first);
    return path !== null && handler ? { path, handler } : null;
}

function environmentRead(node: Node): string | null {
    if (node.type === 'subscript' && fieldText(node, 'value') === 'os.environ') {
        return pythonLiteral(node.childForFieldName('subscript'));
    }
    const reads = node.type === 'call' && /^(os\.getenv|os\.environ\.get)$/.test(fieldText(node, 'function'));
    return reads ? pythonLiteral(argumentsOf(node)[0]) : null;
}

function kafkaFacts(receiver: string, method: string, args: readonly Node[]): Fact[] {
    const first = pythonLiteral(args[0]);
    if (method === 'KafkaConsumer' || method === 'subscribe') {
        const nodes = args[0]?.type === 'list' ? children(args[0]) : args;
        return nodes.map(pythonLiteral).filter((name): name is string => name !== null)
            .map((name) => topicFact(name, 'CONSUMES_EVENT'));
    }
    const produces = /^(send|produce)$/.test(method) && /producer|kafka/i.test(receiver);
    return produces && first ? [topicFact(first, 'PRODUCES_EVENT')] : [];
}

function callFacts(call: Node): Fact[] {
    const target = call.childForFieldName('function');
    const receiver = target?.type === 'attribute' ? fieldText(target, 'object') : '';
    const method = target?.type === 'attribute' ? fieldText(target, 'attribute') : target?.text ?? '';
    const args = argumentsOf(call);
    const url = pythonLiteral(args[0]);
    if (/^(requests|httpx)$/.test(receiver) && VERB.test(method) && url) {
        // An f-string placeholder is a path parameter
        return clientFacts('*', method.toUpperCase(), url.replace(/\{[^}]*\}/g, '{}'));
    }
    return kafkaFacts(receiver, method, args);
}

export function pythonFacts(node: Node, context: ModuleContext): Fact[] {
    const env = environmentRead(node);
    const read = env ? configFacts(context, env) : [];
    if (node.type === 'call') {
        return [...read, ...callFacts(node)];
    }
    if (node.type === 'assignment' && fieldText(node, 'left') === '__tablename__') {
        const table = pythonLiteral(node.childForFieldName('right'));
        return table ? [{ key: tableKey(context, table), kind: 'READS_TABLE', confidence: 2 }] : [];
    }
    return node.type === 'string' ? sqlFacts(context, pythonLiteral(node) ?? '') : read;
}
