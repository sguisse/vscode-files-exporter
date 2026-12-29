import { request } from 'node:http';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

/** The endpoint comes from a configuration file a repository may supply: only this machine is allowed. */
export function loopbackUrl(base: string, path: string): URL {
    const url = new URL(`${base.replace(/\/+$/, '')}${path}`);
    // Plain HTTP only: a local model server needs no TLS, and nothing else is reachable
    if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname) || url.username || url.password) {
        throw new Error(`The local retriever only talks to http://localhost, not ${url.protocol}//${url.hostname}.`);
    }
    return url;
}

/** JSON over HTTP. Redirects are not followed: any status outside 2xx fails. */
export function requestJson<T>(url: URL, body: object | null, signal: AbortSignal): Promise<T> {
    const payload = body ? JSON.stringify(body) : null;
    return new Promise((resolve, reject) => {
        const call = request(url, {
            method: payload ? 'POST' : 'GET',
            headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
            signal
        }, (response) => {
            const chunks: Buffer[] = [];
            let size = 0;
            response.on('data', (chunk: Buffer) => {
                size += chunk.length;
                if (size > MAX_RESPONSE_BYTES) {
                    call.destroy(new Error('The model server response is too large.'));
                }
                chunks.push(chunk);
            });
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                const status = response.statusCode ?? 0;
                if (status < 200 || status >= 300) {
                    reject(new Error(`Model server HTTP ${status}: ${text.slice(0, 200)}`));
                    return;
                }
                try {
                    resolve(JSON.parse(text || '{}') as T);
                } catch {
                    reject(new Error('The model server did not return JSON.'));
                }
            });
        });
        call.on('error', reject);
        call.end(payload ?? undefined);
    });
}
