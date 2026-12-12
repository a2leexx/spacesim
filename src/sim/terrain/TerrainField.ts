import { fbm3, ridgedMultifractal3, seedOf } from '../noise';
import { len, scale, sub, v3, type Vec3 } from '../vec3';
import type { Body } from '../body';
import { TERRAIN_DEFINITION } from './TerrainDefinition';

export const PAD_RADIUS = TERRAIN_DEFINITION.padRadius;

const smooth = (t: number) => t * t * (3 - 2 * t);

export interface TerrainFields {
    height: number;
    mountainMask: number;
}

export function terrainFields(body: Body, p: Vec3): TerrainFields {
    const seed = seedOf(body.id);
    const { biome, warp, plains: plainParams, mountains: mountainParams } = TERRAIN_DEFINITION;
    const warpPoint = scale(p, warp.frequency);
    const warpedP = {
        x: p.x + fbm3(warpPoint, warp.octaves, seed + warp.seedOffsets[0]) * warp.amplitude,
        y: p.y + fbm3(warpPoint, warp.octaves, seed + warp.seedOffsets[1]) * warp.amplitude,
        z: p.z + fbm3(warpPoint, warp.octaves, seed + warp.seedOffsets[2]) * warp.amplitude,
    };

    const rawBiome = fbm3(scale(warpedP, biome.frequency), biome.octaves, seed);
    const biome01 = rawBiome * 0.5 + 0.5;
    const mountainMask = smooth(
        Math.max(0, Math.min(1, (biome01 - biome.maskLow) / (biome.maskHigh - biome.maskLow)))
    );

    const terrain = scale(p, TERRAIN_DEFINITION.terrainFrequency);
    const plains =
        fbm3(terrain, plainParams.octaves, seed + plainParams.seedOffset) * plainParams.amplitude;
    const rawRidge = ridgedMultifractal3(
        terrain,
        mountainParams.octaves,
        seed + mountainParams.seedOffset
    );
    const mountains = Math.max(0, rawRidge - mountainParams.ridgeBase) * mountainParams.amplitude;

    let height =
        plains * (1 - mountainMask * mountainParams.plainAttenuation) + mountains * mountainMask;

    const pad = v3(0, body.radius, 0);
    const distance = len(sub(p, pad));
    if (distance < PAD_RADIUS) height *= smooth(distance / PAD_RADIUS);

    return { height, mountainMask };
}

// Height above mean radius (metres) at a planet-centered surface point.
export function surfaceHeight(body: Body, p: Vec3): number {
    return terrainFields(body, p).height;
}
