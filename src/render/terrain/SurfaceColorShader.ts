import { TERRAIN_FIELD_GLSL } from './GpuTerrainField';

export const NEAR_HEIGHT_BLEND_MIN_ALT_M = 1500;
export const NEAR_HEIGHT_BLEND_MAX_ALT_M = 15000;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

// Weight of exact vertex-mesh height in terrain color: 1 near the surface,
// 0 from orbit. Shared per frame across all leaves, so leaves never seam.
export function nearHeightBlendWeight(altAboveSeaMeters: number): number {
    return (
        1 - smoothstep(NEAR_HEIGHT_BLEND_MIN_ALT_M, NEAR_HEIGHT_BLEND_MAX_ALT_M, altAboveSeaMeters)
    );
}

export const BIOME_PALETTE_GLSL = /* glsl */ `
uniform vec3 uBaseColor;
uniform vec3 uOceanColor;

vec3 biomePalette(float hRel, float mountainMask, float oceanEnabled, float oceanLevel) {
    if (oceanEnabled > 0.5 && hRel < 0.0) {
        return uOceanColor;
    }
    float height = hRel + oceanLevel;
    vec3 plains = uBaseColor * (0.85 + 0.15 * clamp(height / 150.0, -1.0, 1.0));
    vec3 rock = mix(uBaseColor * 0.45, vec3(0.24, 0.21, 0.18), 0.72);
    vec3 color = mix(plains, rock, mountainMask);
    return mix(color, vec3(0.85, 0.88, 0.92), smoothstep(1800.0, 3500.0, height));
}
`;

export const BIOME_GLSL = /* glsl */ `
${TERRAIN_FIELD_GLSL}
${BIOME_PALETTE_GLSL}

vec3 biomeColor(vec3 direction) {
    float height;
    float mountainMask;
    terrainFields(direction * uRadius, height, mountainMask);
    return biomePalette(height - uOceanLevel, mountainMask, uOceanEnabled, uOceanLevel);
}
`;
