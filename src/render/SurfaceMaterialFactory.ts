import * as THREE from 'three';
import type { Body } from '../sim/body';
import { bodyColor } from './appearance';
import { BIOME_GLSL, BIOME_PALETTE_GLSL } from './terrain/SurfaceColorShader';
import { permutationTexture } from './terrain/GpuTerrainField';
import { applyGpuTerrainVertex } from './terrain/TerrainVertexShader';
import { applySkyFill, type SkyFillLight } from './SkyFillLight';
import { applyPlanetHorizonOcclusion, type PlanetHorizonOcclusion } from './PlanetHorizon';
import { applyAerialPerspective, type AerialPerspective } from './AerialPerspective';

export type SurfaceGeometryKind = 'sphere' | 'gpuTerrain';

export interface SurfaceMaterialVariants {
    procedural: THREE.MeshStandardMaterial;
    baked: THREE.MeshStandardMaterial;
}

export function surfaceDirection(kind: SurfaceGeometryKind): string {
    if (kind === 'gpuTerrain') return 'terrainDirection(position.xy)';
    return 'normalize(position)';
}

function baseMaterial(
    vertexColors: boolean,
    kind: SurfaceGeometryKind
): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 1,
        side: kind === 'sphere' ? THREE.FrontSide : THREE.DoubleSide,
        vertexColors,
    });
}

export function createProceduralSurfaceMaterial(
    body: Body,
    kind: SurfaceGeometryKind,
    skyFill?: SkyFillLight,
    horizon?: PlanetHorizonOcclusion,
    aerial?: AerialPerspective
): THREE.MeshStandardMaterial {
    const material = baseMaterial(true, kind);
    const permTexture = permutationTexture(body);
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uPerm = { value: permTexture };
        shader.uniforms.uRadius = { value: body.radius };
        shader.uniforms.uOceanEnabled = { value: body.ocean ? 1 : 0 };
        shader.uniforms.uOceanLevel = { value: body.ocean?.level ?? 0 };
        shader.uniforms.uOceanColor = {
            value: new THREE.Color(body.ocean?.color ?? 0x164a78),
        };
        shader.uniforms.uBaseColor = { value: new THREE.Color(bodyColor(body)) };
        if (kind === 'gpuTerrain') applyGpuTerrainVertex(shader, material, body.radius);
        const direction = surfaceDirection(kind);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${BIOME_GLSL}`)
            .replace(
                '#include <color_vertex>',
                `#include <color_vertex>\nvColor.rgb = biomeColor(${direction});`
            );
    };
    material.addEventListener('dispose', () => permTexture.dispose());
    if (skyFill && kind === 'gpuTerrain') applySkyFill(material, skyFill);
    if (horizon && kind === 'gpuTerrain') applyPlanetHorizonOcclusion(material, horizon);
    if (aerial && kind === 'gpuTerrain' && body.atmosphere)
        applyAerialPerspective(material, aerial);
    return material;
}

export function nearColorBlendUniform(material: THREE.Material): THREE.IUniform<number> {
    return (material.userData.nearColorBlend ??= { value: 0 });
}

function createBakedMaterial(
    body: Body,
    kind: SurfaceGeometryKind,
    target: THREE.WebGLCubeRenderTarget,
    skyFill?: SkyFillLight,
    horizon?: PlanetHorizonOcclusion,
    aerial?: AerialPerspective
): THREE.MeshStandardMaterial {
    const material = baseMaterial(false, kind);
    material.customProgramCacheKey = () => `planet-surface-cubemap-${kind}`;
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uSurfaceMap = { value: target.texture };
        const uOceanLevel = { value: body.ocean?.level ?? 0 };
        const uOceanEnabled = { value: body.ocean ? 1 : 0 };
        shader.uniforms.uOceanLevel = uOceanLevel;
        shader.uniforms.uOceanEnabled = uOceanEnabled;
        shader.uniforms.uBaseColor = { value: new THREE.Color(bodyColor(body)) };
        shader.uniforms.uOceanColor = {
            value: new THREE.Color(body.ocean?.color ?? 0x164a78),
        };
        if (kind === 'gpuTerrain') {
            applyGpuTerrainVertex(shader, material, body.radius);
            shader.uniforms.uNearBlend = nearColorBlendUniform(material);
            const commonVertex =
                '#include <common>\nuniform float uOceanLevel;\nvarying vec3 vSurfaceDirection;\nvarying float vRelHeight;';
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', commonVertex)
                .replace(
                    '#include <color_vertex>',
                    `#include <color_vertex>
    vSurfaceDirection = ${surfaceDirection(kind)};
    ivec2 colorTexel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + ivec2(position.xy);
    vRelHeight = texelFetch(uTerrainHeight, colorTexel, BASE_LEVEL).r - uOceanLevel;`
                );
            shader.fragmentShader = shader.fragmentShader
                .replace(
                    '#include <common>',
                    `#include <common>
    uniform samplerCube uSurfaceMap;
    uniform float uOceanLevel;
    uniform float uOceanEnabled;
    uniform float uNearBlend;
    varying vec3 vSurfaceDirection;
    varying float vRelHeight;
    ${BIOME_PALETTE_GLSL}`
                )
                .replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
    vec2 surf = texture(uSurfaceMap, normalize(vSurfaceDirection)).rg;
    float hRel = surf.x;
    if (uNearBlend > 0.001) hRel = mix(surf.x, vRelHeight, uNearBlend);
    diffuseColor.rgb = biomePalette(hRel, surf.y, uOceanEnabled, uOceanLevel);`
                );
            return;
        }

        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vSurfaceDirection;')
            .replace(
                '#include <color_vertex>',
                `#include <color_vertex>\nvSurfaceDirection = ${surfaceDirection(kind)};`
            );
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
    uniform samplerCube uSurfaceMap;
    uniform float uOceanLevel;
    uniform float uOceanEnabled;
    varying vec3 vSurfaceDirection;
    ${BIOME_PALETTE_GLSL}`
            )
            .replace(
                '#include <color_fragment>',
                `#include <color_fragment>
    vec2 surf = texture(uSurfaceMap, normalize(vSurfaceDirection)).rg;
    diffuseColor.rgb = biomePalette(surf.x, surf.y, uOceanEnabled, uOceanLevel);`
            );
    };
    if (skyFill && kind === 'gpuTerrain') applySkyFill(material, skyFill);
    if (horizon && kind === 'gpuTerrain') applyPlanetHorizonOcclusion(material, horizon);
    if (aerial && kind === 'gpuTerrain' && body.atmosphere)
        applyAerialPerspective(material, aerial);
    return material;
}

export function createSurfaceMaterials(
    body: Body,
    kind: SurfaceGeometryKind,
    target: THREE.WebGLCubeRenderTarget,
    skyFill?: SkyFillLight,
    horizon?: PlanetHorizonOcclusion,
    aerial?: AerialPerspective
): SurfaceMaterialVariants {
    return {
        procedural: createProceduralSurfaceMaterial(body, kind, skyFill, horizon, aerial),
        baked: createBakedMaterial(body, kind, target, skyFill, horizon, aerial),
    };
}
