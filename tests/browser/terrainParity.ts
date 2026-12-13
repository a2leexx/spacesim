import * as THREE from 'three';
import type { Body } from '../../src/sim/body';
import { createTerrainTile } from '../../src/sim/terrain/TerrainTile';
import type { QNode } from '../../src/sim/planetGrid';
import { TerrainHeightAtlas } from '../../src/render/terrain/TerrainHeightAtlas';

export interface TerrainParityResult {
    samples: number;
    maxErrorMetres: number;
    tiles: {
        node: QNode;
        maxErrorMetres: number;
        worst: { index: number; cpu: number; gpu: number };
        cpuRange: [number, number];
        gpuRange: [number, number];
    }[];
}

export async function measureTerrainParity(): Promise<TerrainParityResult> {
    const renderer = new THREE.WebGLRenderer();
    const body = {
        id: '1a',
        radius: 6.371e5,
        ocean: { level: 0, color: 0x164a78 },
    } as Body;
    const nodes: QNode[] = [
        { face: 2, depth: 4, ix: 7, iz: 7 },
        { face: 0, depth: 3, ix: 2, iz: 5 },
        { face: 4, depth: 2, ix: 1, iz: 3 },
    ];
    const atlas = new TerrainHeightAtlas(renderer, body);
    let maxErrorMetres = 0;
    let samples = 0;
    const tiles: TerrainParityResult['tiles'] = [];
    try {
        if (!atlas.reserve(nodes)) throw new Error('Unable to reserve parity tiles.');
        if (atlas.bake(nodes, nodes.length) === null) {
            throw new Error('R32F terrain atlas is not renderable.');
        }
        for (const node of nodes) {
            const [x, y] = atlas.originOf(node);
            const gpu = new Float32Array(19 * 19);
            renderer.readRenderTargetPixels(atlas.target, x, y, 19, 19, gpu);
            const cpu = createTerrainTile(body, node, 1).heights;
            let tileMax = 0;
            let worst = { index: 0, cpu: 0, gpu: 0 };
            let cpuMin = Infinity;
            let cpuMax = -Infinity;
            let gpuMin = Infinity;
            let gpuMax = -Infinity;
            for (let i = 0; i < cpu.length; i++) {
                const error = Math.abs(cpu[i] - gpu[i]);
                if (error > tileMax) {
                    tileMax = error;
                    worst = { index: i, cpu: cpu[i], gpu: gpu[i] };
                }
                cpuMin = Math.min(cpuMin, cpu[i]);
                cpuMax = Math.max(cpuMax, cpu[i]);
                gpuMin = Math.min(gpuMin, gpu[i]);
                gpuMax = Math.max(gpuMax, gpu[i]);
                maxErrorMetres = Math.max(maxErrorMetres, error);
                samples++;
            }
            tiles.push({
                node,
                maxErrorMetres: tileMax,
                worst,
                cpuRange: [cpuMin, cpuMax],
                gpuRange: [gpuMin, gpuMax],
            });
        }
    } finally {
        atlas.dispose();
        renderer.dispose();
    }
    return { samples, maxErrorMetres, tiles };
}

export async function runTerrainParity(): Promise<TerrainParityResult> {
    const result = await measureTerrainParity();
    if (result.maxErrorMetres > 0.05) {
        throw new Error(
            `CPU/GPU terrain mismatch: ${result.maxErrorMetres} m over ${result.samples} samples.`
        );
    }
    return result;
}
