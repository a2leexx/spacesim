import { describe, expect, it } from 'vitest';
import { GpuFrameTimer } from '../../src/render/GpuFrameTimer';

const TIME_ELAPSED_EXT = 0x88bf;
const GPU_DISJOINT_EXT = 0x8fbb;
const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;

type FakeQuery = {
    ns: number;
    available: boolean;
    began: boolean;
    ended: boolean;
    deleted: boolean;
};

function fakeGl(options: { supported?: boolean } = {}) {
    const queries: FakeQuery[] = [];
    let disjoint = false;
    const gl = {
        QUERY_RESULT,
        QUERY_RESULT_AVAILABLE,
        createQuery: () => {
            const q: FakeQuery = {
                ns: 0,
                available: false,
                began: false,
                ended: false,
                deleted: false,
            };
            queries.push(q);
            return q;
        },
        beginQuery: (...args: unknown[]) => {
            (args[1] as FakeQuery).began = true;
        },
        endQuery: () => {
            queries.find((q) => q.began && !q.ended)!.ended = true;
        },
        getQueryParameter: (q: FakeQuery, pname: number) => {
            if (pname === QUERY_RESULT_AVAILABLE) return q.available;
            if (pname === QUERY_RESULT) return q.ns;
            throw new Error(`unexpected pname ${pname}`);
        },
        getParameter: (pname: number) => {
            if (pname === GPU_DISJOINT_EXT) return disjoint;
            throw new Error(`unexpected pname ${pname}`);
        },
        deleteQuery: (q: FakeQuery) => {
            q.deleted = true;
        },
        getExtension: (name: string) =>
            name === 'EXT_disjoint_timer_query_webgl2' && options.supported !== false
                ? { TIME_ELAPSED_EXT, GPU_DISJOINT_EXT }
                : null,
    };
    return {
        gl: gl as unknown as WebGL2RenderingContext,
        queries,
        setDisjoint: (v: boolean) => {
            disjoint = v;
        },
    };
}

describe('GpuFrameTimer', () => {
    it('is a no-op when the extension is unavailable', () => {
        const { gl, queries } = fakeGl({ supported: false });
        const timer = new GpuFrameTimer(gl);
        expect(timer.supported).toBe(false);
        timer.begin();
        timer.end();
        timer.collect();
        expect(queries).toHaveLength(0);
        expect(timer.averageMs()).toBeNull();
    });

    it('creates one query per frame and averages completed results', () => {
        const { gl, queries } = fakeGl();
        const timer = new GpuFrameTimer(gl);
        expect(timer.supported).toBe(true);
        expect(timer.averageMs()).toBeNull();

        for (let i = 0; i < 3; i++) {
            timer.begin();
            timer.end();
        }
        expect(queries).toHaveLength(3);
        expect(queries.every((q) => q.began && q.ended)).toBe(true);

        timer.collect();
        expect(timer.averageMs()).toBeNull();

        queries[0].ns = 4e6;
        queries[0].available = true;
        queries[2].ns = 10e6;
        queries[2].available = true;
        timer.collect();

        expect(timer.averageMs()).toBeCloseTo(4 + (10 - 4) * 0.1, 6);
        expect(queries[0].deleted).toBe(true);
        expect(queries[1].deleted).toBe(false);
        expect(queries[2].deleted).toBe(true);

        queries[1].ns = 20e6;
        queries[1].available = true;
        timer.collect();
        const first = 4 + (10 - 4) * 0.1;
        expect(timer.averageMs()).toBeCloseTo(first + (20 - first) * 0.1, 6);
    });

    it('ignores begin while a frame query is active and end without begin', () => {
        const { gl, queries } = fakeGl();
        const timer = new GpuFrameTimer(gl);
        timer.begin();
        timer.begin();
        timer.end();
        timer.end();
        expect(queries).toHaveLength(1);
        expect(queries[0].began).toBe(true);
        expect(queries[0].ended).toBe(true);
        timer.end();
        timer.collect();
    });

    it('discards pending queries and clears the average on a disjoint event', () => {
        const { gl, queries, setDisjoint } = fakeGl();
        const timer = new GpuFrameTimer(gl);
        timer.begin();
        timer.end();
        queries[0].ns = 4e6;
        queries[0].available = true;
        timer.collect();
        expect(timer.averageMs()).toBe(4);

        timer.begin();
        timer.end();
        queries[1].ns = 8e6;
        queries[1].available = true;
        setDisjoint(true);
        timer.collect();
        expect(queries[1].deleted).toBe(true);
        expect(timer.averageMs()).toBeNull();
    });
});
