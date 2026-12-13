import { TERRAIN_FIELD_GLSL } from './GpuTerrainField';

export const BIOME_GLSL = /* glsl */ `
${TERRAIN_FIELD_GLSL}
uniform vec3 uBaseColor;
uniform vec3 uOceanColor;

vec3 biomeColor(vec3 direction) {
    float height;
    float mountainMask;
    terrainFields(direction * uRadius, height, mountainMask);
    if (uOceanEnabled > 0.5 && height < uOceanLevel) {
        float depth = clamp((uOceanLevel - height) / 3500.0, 0.0, 1.0);
        return uOceanColor * mix(0.8, 0.35, depth);
    }
    vec3 plains = uBaseColor * (0.85 + 0.15 * clamp(height / 150.0, -1.0, 1.0));
    vec3 rock = mix(uBaseColor * 0.45, vec3(0.24, 0.21, 0.18), 0.72);
    vec3 color = mix(plains, rock, mountainMask);
    return mix(color, vec3(0.85, 0.88, 0.92), smoothstep(1800.0, 3500.0, height));
}
`;
