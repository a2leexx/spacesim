import * as THREE from 'three';
import { sub, len, type Vec3 } from '../sim/vec3';
import { bodyPosition } from '../sim/world';
import type { Game } from '../game';
import { planckColor, starBrightness, SUN_TEMPERATURE } from './appearance';

// Exposure: turns the star's packed pixel radiance into screen radiance.
// ~2e5 puts a neighbour at 3000 AU near white when its flux is packed into the
// 1-px-radius core footprint (area ≈ π), i.e. 2e5 · π ≈ 6e5 here.
export const EXPOSURE = 6e5;
// Smallest on-screen core radius, so a sub-pixel star never vanishes in
// rasterisation — it fades as 1/d² instead of flickering out.
export const MIN_CORE_PX = 1;
// Quad outer radius / core radius. The core is 1/HALO of the quad radius.
export const HALO = 4;
// Lens glare: the halo radius grows with the logarithm of the total incident
// flux, like veiling glare in a real camera (saturating, not linear).
export const GLARE_MIN_PX = 2;
export const GLARE_LOG_SCALE = 3.5;
// Diffraction spikes fade in only for bright sources, so distant points stay clean.
export const SPIKE_LOG_START = 2;
export const SPIKE_LOG_FULL = 4.5;

export interface StarScreen {
    quadRadiusPx: number;
    coreRadiusPx: number;
    glareRadiusPx: number;
    // Unclamped packed pixel radiance (before Reinhard); the shader tone-maps it.
    flux: number;
    spikeStrength: number;
}

// Reinhard shoulder: maps [0, ∞) into [0, 1) without a hard clip, so a bright
// core keeps some gradation instead of flattening to a white disc.
export function reinhard(x: number): number {
    return x / (1 + x);
}

function smoothstep(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

// Photometry for one star on screen.
//   - The core keeps the star's true angular size while it is resolved.
//   - Below MIN_CORE_PX the core is clamped and its radiance carries the true
//     flux: flux = EXPOSURE * (trueRadius / coreRadius)² ∝ 1/d² in that regime.
//   - Total incident flux (∝ 1/d²) drives a logarithmic glare halo and spikes,
//     so nearby suns read as visually bright stars, not flat points.
//   - Temperature enters as a separate multiplier (T / T_sun)^4: it scales
//     brightness (∝ R²T⁴) but NOT angular size — white dwarfs are hot yet tiny,
//     red giants are cool yet huge, so radius and temperature are independent.
export function starScreen(
    radius: number,
    distance: number,
    pxPerRad: number,
    temperature: number = SUN_TEMPERATURE
): StarScreen {
    const s = starBrightness(temperature);
    const finite = distance > 0;
    const trueRadiusPx = finite ? (radius / distance) * pxPerRad : Infinity;
    const coreRadiusPx = Math.max(trueRadiusPx, MIN_CORE_PX);
    const coverage = finite ? (trueRadiusPx / coreRadiusPx) ** 2 : 1;
    const flux = EXPOSURE * coverage * s;

    // Total flux the lens collects (dropping constants): ∝ trueRadius² ∝ 1/d².
    const total = finite ? EXPOSURE * trueRadiusPx * trueRadiusPx * s : EXPOSURE * s;
    const logTotal = Math.log10(Math.max(total, 1));
    const glareRadiusPx = GLARE_MIN_PX + GLARE_LOG_SCALE * Math.max(0, logTotal);

    const quadRadiusPx = Math.max(coreRadiusPx * HALO, glareRadiusPx * 1.15);
    const spikeStrength = smoothstep(SPIKE_LOG_START, SPIKE_LOG_FULL, logTotal);

    return { quadRadiusPx, coreRadiusPx, glareRadiusPx, flux, spikeStrength };
}

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uQuadRadiusPx;
uniform float uViewportHeightPx;
uniform float uTanHalfFov;
varying vec2 vUv;
void main() {
  vUv = uv;
  // Billboard: place the quad around the star's view-space center, sized so
  // its radius is exactly uQuadRadiusPx pixels at that depth.
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float depth = max(-mv.z, 1e-9);
  float unitsPerPx = 2.0 * depth * uTanHalfFov / uViewportHeightPx;
  mv.xy += position.xy * (uQuadRadiusPx * unitsPerPx);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
#include <logdepthbuf_pars_fragment>
uniform float uQuadRadiusPx;
uniform float uCoreRadiusPx;
uniform float uGlareRadiusPx;
uniform float uFlux;
uniform float uSpikeStrength;
uniform vec3 uCoreColor;
uniform vec3 uHaloColor;
varying vec2 vUv;
void main() {
  vec2 c = (vUv - 0.5) * 2.0;
  float d = length(c) * uQuadRadiusPx;   // distance from center, in pixels
  float ang = atan(c.y, c.x);

  float e = uFlux / (1.0 + uFlux);       // Reinhard tone map

  // Core disk with a soft edge at the true angular radius.
  float core = 1.0 - smoothstep(uCoreRadiusPx * 0.75, uCoreRadiusPx, d);

  // Glare halo: quadratic falloff from the core edge out to the glare radius.
  float gr = max(uGlareRadiusPx, uCoreRadiusPx + 1.0);
  float h = clamp(1.0 - (d - uCoreRadiusPx) / (gr - uCoreRadiusPx), 0.0, 1.0);
  float halo = h * h;

  // Diffraction spikes: four rays (|cos 2θ| peaks), fading with distance.
  float spikeFn = pow(abs(cos(ang * 2.0)), 32.0);
  float spikeFall = clamp(1.0 - d / gr, 0.0, 1.0);
  float spike = spikeFn * spikeFall * spikeFall * uSpikeStrength;

  vec3 coreCol = uCoreColor;
  vec3 haloCol = uHaloColor;
  vec3 col = e * (core * coreCol + halo * 0.55 * haloCol + spike * 0.9 * haloCol);
  gl_FragColor = vec4(col, 1.0);
  #include <logdepthbuf_fragment>
}
`;

function starMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms: {
            uQuadRadiusPx: { value: MIN_CORE_PX * HALO },
            uCoreRadiusPx: { value: MIN_CORE_PX },
            uGlareRadiusPx: { value: GLARE_MIN_PX },
            uFlux: { value: EXPOSURE },
            uSpikeStrength: { value: 0 },
            uCoreColor: { value: new THREE.Color(1.0, 0.98, 0.93) },
            uHaloColor: { value: new THREE.Color(1.0, 0.74, 0.45) },
            uViewportHeightPx: { value: 800 },
            uTanHalfFov: { value: Math.tan((30 * Math.PI) / 180) },
        },
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
    });
}

// Visible disks for every star: screen-sized billboards at the true positions.
// The core subtends the true angular size while resolved, then holds a pixel
// footprint and fades by 1/d². A logarithmic glare halo and diffraction spikes
// grow with total flux, so nearby suns read as bright stars at any distance.
export class StarView {
    private meshes = new Map<string, THREE.Mesh>();
    private geometry = new THREE.PlaneGeometry(2, 2);

    constructor(private scene: THREE.Scene) {}

    update(game: Game, origin: Vec3, camera: THREE.PerspectiveCamera, viewportHeightPx: number): void {
        const tanHalfFov = 1 / camera.projectionMatrix.elements[5];
        const pxPerRad = viewportHeightPx / 2 / tanHalfFov;

        for (const b of game.fullWorld.bodies) {
            if (b.kind !== 'star') continue;
            let mesh = this.meshes.get(b.id);
            if (!mesh) {
                mesh = new THREE.Mesh(this.geometry, starMaterial());
                mesh.frustumCulled = false;
                this.meshes.set(b.id, mesh);
                this.scene.add(mesh);
            }
            const p = sub(bodyPosition(game.fullWorld, b.id, game.time), origin);
            mesh.position.set(p.x, p.y, p.z);

            const temperature = b.appearance?.temperature ?? SUN_TEMPERATURE;
            const screen = starScreen(b.radius, len(p), pxPerRad, temperature);
            const u = (mesh.material as THREE.ShaderMaterial).uniforms;
            u.uQuadRadiusPx.value = screen.quadRadiusPx;
            u.uCoreRadiusPx.value = screen.coreRadiusPx;
            u.uGlareRadiusPx.value = screen.glareRadiusPx;
            u.uFlux.value = screen.flux;
            u.uSpikeStrength.value = screen.spikeStrength;
            u.uViewportHeightPx.value = viewportHeightPx;
            u.uTanHalfFov.value = tanHalfFov;

            // Colour from the star's temperature: the core is nearly white-hot,
            // the halo keeps the full spectral tint.
            const tint = planckColor(temperature);
            (u.uHaloColor.value as THREE.Color).setHex(tint);
            (u.uCoreColor.value as THREE.Color)
                .setHex(tint)
                .lerp(new THREE.Color(1, 1, 1), 0.5);
        }
    }
}