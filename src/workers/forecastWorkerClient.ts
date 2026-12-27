import {
    executeForecastRequest,
    type ForecastKind,
    type ForecastRequest,
    type ForecastResponse,
} from './forecastWorkerCore';

export interface ForecastWorkerLike {
    onmessage: ((event: MessageEvent<ForecastResponse>) => void) | null;
    onerror: (() => void) | null;
    postMessage(request: ForecastRequest): void;
    terminate(): void;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ForecastRequestParams = DistributiveOmit<ForecastRequest, 'kind' | 'seq'>;

// Runs one forecast kind off the main thread when Worker exists, otherwise
// synchronously in-process (unit tests). While busy, at most one newest pending
// request is kept; superseded in-flight results are dropped without delivery.
export class ForecastWorkerClient {
    private worker: ForecastWorkerLike | null = null;
    private busy = false;
    private current: ForecastRequest | null = null;
    private pending: ForecastRequest | null = null;
    private seq = 0;
    private disposed = false;

    constructor(
        private kind: ForecastKind,
        private onResult: (response: ForecastResponse) => void,
        createWorker?: () => ForecastWorkerLike
    ) {
        if (createWorker) {
            this.worker = createWorker();
        } else if (typeof Worker !== 'undefined') {
            this.worker = new Worker(new URL('./forecastWorker.ts', import.meta.url), {
                type: 'module',
            }) as unknown as ForecastWorkerLike;
        }
        if (this.worker) {
            this.worker.onmessage = (event) => this.handleMessage(event.data);
            this.worker.onerror = () => this.fallbackToSync();
        }
    }

    request(params: ForecastRequestParams): void {
        if (this.disposed) return;
        const request = {
            ...params,
            kind: this.kind,
            seq: ++this.seq,
        } as ForecastRequest;
        if (!this.worker) {
            this.onResult(executeForecastRequest(request));
            return;
        }
        if (this.busy) {
            this.pending = request;
            return;
        }
        this.busy = true;
        this.current = request;
        this.worker.postMessage(request);
    }

    dispose(): void {
        this.disposed = true;
        this.pending = null;
        this.current = null;
        this.worker?.terminate();
        this.worker = null;
    }

    private handleMessage(response: ForecastResponse): void {
        if (this.disposed) return;
        if (this.pending) {
            const next = this.pending;
            this.pending = null;
            this.current = next;
            this.worker?.postMessage(next);
            return;
        }
        this.busy = false;
        this.current = null;
        this.onResult(response);
    }

    private fallbackToSync(): void {
        const latest = this.pending ?? this.current;
        this.worker?.terminate();
        this.worker = null;
        this.pending = null;
        this.current = null;
        this.busy = false;
        if (latest && !this.disposed) {
            this.onResult(executeForecastRequest(latest));
        }
    }
}
