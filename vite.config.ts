import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

function devBridgePlugin(): Plugin {
    return {
        name: 'dev-bridge',
        apply: 'serve',
        configureServer(server) {
            const queue: { id: string; code: string; client: string | null }[] = [];
            const pendingPolls = new Map();
            const waiters = new Map();
            const clients = new Map();

            server.middlewares.use('/__bridge', (req, res) => {
                const r = req as unknown as {
                    url?: string;
                    method?: string;
                    headers: Record<string, string | string[] | undefined>;
                    setEncoding(enc: string): void;
                    on(event: string, cb: (chunk: string) => void): void;
                };
                const url = new URL(r.url || '/', 'http://localhost');
                const send = (status: number, data?: unknown): void => {
                    const body = data === undefined ? '' : JSON.stringify(data);
                    res.writeHead(status, {
                        'Access-Control-Allow-Origin': '*',
                        'Content-Type': 'application/json',
                        'Cache-Control': 'no-store',
                    });
                    res.end(body);
                };
                const readBody = (): Promise<string> =>
                    new Promise((resolve) => {
                        let text = '';
                        r.setEncoding('utf8');
                        r.on('data', (chunk: string) => {
                            text += chunk;
                        });
                        r.on('end', () => resolve(text));
                    });
                const parseBody = (
                    raw: string
                ): {
                    id?: string;
                    code?: string;
                    client?: string;
                    timeoutMs?: number;
                } => {
                    try {
                        return JSON.parse(raw || '{}');
                    } catch {
                        return {};
                    }
                };
                const deliver = (): void => {
                    for (const [clientId, entry] of pendingPolls) {
                        const idx = queue.findIndex(
                            (t) => !t.client || t.client === (clientId as string)
                        );
                        if (idx === -1) continue;
                        const task = queue.splice(idx, 1)[0];
                        pendingPolls.delete(clientId);
                        clearTimeout(entry.timer);
                        entry.send(200, task);
                    }
                };

                if (r.method === 'GET' && url.pathname === '/poll') {
                    const clientId = url.searchParams.get('client') || 'anonymous';
                    clients.set(clientId, {
                        lastSeen: Date.now(),
                        ua: r.headers['user-agent'] || '',
                    });
                    const prev = pendingPolls.get(clientId);
                    if (prev) {
                        clearTimeout(prev.timer);
                        pendingPolls.delete(clientId);
                        prev.send(204);
                    }
                    const entry = {
                        send,
                        timer: setTimeout(() => {
                            if (pendingPolls.get(clientId) !== entry) return;
                            pendingPolls.delete(clientId);
                            send(204);
                        }, 20_000),
                    };
                    pendingPolls.set(clientId, entry);
                    r.on('close', () => {
                        if (pendingPolls.get(clientId) === entry) {
                            pendingPolls.delete(clientId);
                            clearTimeout(entry.timer);
                        }
                    });
                    deliver();
                    return;
                }
                if (r.method === 'POST' && url.pathname === '/result') {
                    void readBody().then((raw) => {
                        const body = parseBody(raw);
                        const waiter = waiters.get(body.id);
                        if (waiter) {
                            waiters.delete(body.id);
                            clearTimeout(waiter.timer);
                            waiter.resolve(body);
                        }
                        send(204);
                    });
                    return;
                }
                if (r.method === 'POST' && url.pathname === '/exec') {
                    void readBody().then(async (raw) => {
                        const body = parseBody(raw);
                        const id =
                            't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
                        const timeoutMs = Math.min(body.timeoutMs || 60_000, 300_000);
                        const promise = new Promise<unknown>((resolve) => {
                            const timer = setTimeout(() => {
                                waiters.delete(id);
                                const idx = queue.findIndex((t) => t.id === id);
                                if (idx !== -1) queue.splice(idx, 1);
                                resolve({ ok: false, error: 'timeout', timeoutMs });
                            }, timeoutMs);
                            waiters.set(id, { resolve, timer });
                        });
                        queue.push({ id, code: body.code || '', client: body.client || null });
                        deliver();
                        send(200, await promise);
                    });
                    return;
                }
                if (r.method === 'GET' && url.pathname === '/clients') {
                    const now = Date.now();
                    const list = [...clients.entries()].map(([id, c]) => ({
                        id,
                        ageMs: now - (c as { lastSeen: number }).lastSeen,
                        ua: (c as { ua: string }).ua,
                    }));
                    send(200, { queueLength: queue.length, clients: list });
                    return;
                }
                send(404, { error: 'not found' });
            });
        },
    };
}

export default defineConfig({
    // GitHub Pages serves this repo from https://a2leexx.github.io/spacesim/, so
    // assets must be referenced under that sub-path.
    base: '/spacesim/',
    plugins: [devBridgePlugin()],
    test: {
        environment: 'node',
        include: ['tests/**/*.test.ts'],
    },
});
