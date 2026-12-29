import * as THREE from 'three';
import type { Body } from '../sim/body';
import { bodyColor } from './appearance';
import { BIOME_GLSL } from './terrain/SurfaceColorShader';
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
        if (kind === 'gpuTerrain') applyGpuTerrainVertex(shader, material, body.radius);
        const varying = 'varying vec3 vSurfaceDirection;';
        const direction = surfaceDirection(kind);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${varying}`)
            .replace(
                '#include <color_vertex>',
                `#include <color_vertex>\nvSurfaceDirection = ${direction};`
            );
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>\n${varying}\nuniform samplerCube uSurfaceMap;`
            )
            .replace(
                '#include <color_fragment>',
                '#include <color_fragment>\ndiffuseColor.rgb = texture(uSurfaceMap, normalize(vSurfaceDirection)).rgb;'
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
