const SMOOTHING = 0.1;

type DisjointTimerQueryExt = {
    readonly TIME_ELAPSED_EXT: number;
    readonly GPU_DISJOINT_EXT: number;
};

// Measures GPU time of one whole frame render with a single
// EXT_disjoint_timer_query_webgl2 query. One query per frame avoids adjacent
// TIME_ELAPSED queries absorbing each other's spans on ANGLE Metal. Results
// arrive a few frames later, so the reading is an exponential moving average
// of completed frames.
export class GpuFrameTimer {
    private ext: DisjointTimerQueryExt | null;
    private active: WebGLQuery | null = null;
    private pending: WebGLQuery[] = [];
    private average: number | null = null;

    constructor(private gl: WebGL2RenderingContext) {
        this.ext = gl.getExtension(
            'EXT_disjoint_timer_query_webgl2'
        ) as DisjointTimerQueryExt | null;
    }

    get supported(): boolean {
        return this.ext !== null;
    }

    begin(): void {
        if (!this.ext || this.active) return;
        const query = this.gl.createQuery();
        if (!query) return;
        this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
        this.active = query;
    }

    end(): void {
        if (!this.ext || !this.active) return;
        this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
        this.pending.push(this.active);
        this.active = null;
    }

    collect(): void {
        if (!this.ext) return;
        if (this.gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
            // A disjoint event invalidates every pending result; keeping them
            // would record garbage GPU times.
            for (const query of this.pending) this.gl.deleteQuery(query);
            this.pending = [];
            this.average = null;
            return;
        }
        const remaining: WebGLQuery[] = [];
        for (const query of this.pending) {
            const available = this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE);
            if (!available) {
                remaining.push(query);
                continue;
            }
            const ms = (this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) as number) / 1e6;
            this.gl.deleteQuery(query);
            this.average =
                this.average === null ? ms : this.average + (ms - this.average) * SMOOTHING;
        }
        this.pending = remaining;
    }

    averageMs(): number | null {
        return this.average;
    }
}
