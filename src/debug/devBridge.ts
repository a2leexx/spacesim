function clientId(): string {
    const key = '__devBridgeClientId';
    let id = sessionStorage.getItem(key);
    if (!id) {
        // crypto.randomUUID is only exposed in secure contexts (HTTPS/localhost);
        // the iPhone opens this dev server over plain HTTP on a LAN IP.
        id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem(key, id);
    }
    return id;
}

function safePayload(body: Record<string, unknown>): string {
    try {
        const s = JSON.stringify(body);
        if (s.length < 8_000_000) return s;
        return JSON.stringify({ id: body.id, ok: true, value: String(body.value) });
    } catch {
        return JSON.stringify({ id: body.id, ok: true, value: String(body.value) });
    }
}

export function startDevBridge(): void {
    const base = `${location.origin}/__bridge`;
    const badge = document.createElement('div');
    badge.style.cssText =
        'position:fixed;left:8px;bottom:54px;z-index:99999;pointer-events:none;' +
        'font:11px monospace;color:#9f9;background:rgba(0,0,0,0.6);padding:2px 5px;';
    badge.textContent = `bridge connecting ${base}`;
    document.body.appendChild(badge);
    const client = clientId();
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
        code: string
    ) => () => Promise<unknown>;

    const run = async (): Promise<void> => {
        for (;;) {
            try {
                const res = await fetch(`${base}/poll?client=${encodeURIComponent(client)}`);
                badge.textContent = `bridge ok ${client.slice(0, 8)}`;
                if (res.status === 200) {
                    const task = (await res.json()) as { id: string; code: string };
                    let payload: Record<string, unknown>;
                    try {
                        const value = await new AsyncFunction(task.code)();
                        payload = { id: task.id, ok: true, value };
                    } catch (err) {
                        payload = {
                            id: task.id,
                            ok: false,
                            error: err instanceof Error ? (err.stack ?? err.message) : String(err),
                        };
                    }
                    await fetch(`${base}/result`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'text/plain' },
                        body: safePayload(payload),
                    });
                }
            } catch (err) {
                badge.textContent = `bridge err: ${err instanceof Error ? err.message : String(err)}`;
                await new Promise((r) => setTimeout(r, 1000));
            }
        }
    };

    void run();
}
