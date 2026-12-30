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
// Minimum fraction of the core probes that must be covered before a star is
// collapsed entirely. Below this the star stays visible with its halo dimmed.
export const FULL_OCCLUSION = 0.999;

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

// Inverse of reversed depth under EXT_clip_control ZERO_TO_ONE (near plane is
// depth 1, far plane is depth 0). Decoding recovers view-space distance w so
// the star pass can compare its own distance against the captured depth.
export function reversedDepthToViewDistance(depth: number, near: number, far: number): number {
    return (near * far) / (depth * (far - near) + near);
}

// Forward encoding, exported for round-trip tests and for callers building
// synthetic depth values.
export function viewDistanceToReversedDepth(distance: number, near: number, far: number): number {
    return (near * (far - distance)) / (distance * (far - near));
}

function logDepthFC(far: number): number {
    return (2 * Math.LN2) / Math.log(far + 1);
}

// Logarithmic depth encoding used when EXT_clip_control is unavailable.
export function logDepthToViewDistance(depth: number, fc: number): number {
    return Math.pow(2, (2 * depth) / fc) - 1;
}

export function viewDistanceToLogDepth(distance: number, fc: number): number {
    return (Math.log2(1 + distance) * fc) / 2;
}

// Fraction of depth samples (0..1) that lie in front of the star: the centre
// sample plus a ring around the core. 0 = fully visible, 1 = fully hidden.
export function occlusionFraction(
    depths: readonly number[],
    starDistance: number,
    near: number,
    far: number,
    reversed = true
): number {
    if (depths.length === 0) return 0;
    let hits = 0;
    const toView = (d: number) =>
        reversed
            ? reversedDepthToViewDistance(d, near, far)
            : logDepthToViewDistance(d, logDepthFC(far));
    for (const d of depths) {
        if (toView(d) < starDistance * 0.9999) hits++;
    }
    return hits / depths.length;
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
uniform float uCoreRadiusPx;
uniform float uViewportHeightPx;
uniform float uViewportWidthPx;
uniform float uTanHalfFov;
uniform sampler2D uDepthTex;
uniform vec2 uDepthSize;
uniform float uNear;
uniform float uFar;
uniform float uDepthFC;
uniform float uDepthReversed;
uniform float uFullOcclusion;
varying vec2 vUv;
varying float vOcclusion;
varying float vStarDistance;

float viewDistance(float d) {
  return uDepthReversed > 0.5 ? (uNear * uFar) / (d * (uFar - uNear) + uNear) : (exp2((2.0 * d) / uDepthFC) - 1.0);
}

float depthAt(vec2 uv) {
  ivec2 p = ivec2(clamp(uv, vec2(0.0), vec2(1.0)) * uDepthSize);
  return texelFetch(uDepthTex, p, 0).r;
}

void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float dist = max(-mv.z, 1e-9);
  vStarDistance = dist;

  // Occlusion probes: the star centre plus eight points on the core circle.
  // A sample in front of the star means the opaque scene covers that point.
  vec4 clipC = projectionMatrix * mv;
  vec2 uvC = (clipC.xy / clipC.w) * 0.5 + 0.5;
  vec2 rpx = vec2(uCoreRadiusPx / uViewportWidthPx, uCoreRadiusPx / uViewportHeightPx);
  float hit = 0.0;
  const int N = 8;
  for (int i = 0; i < N; i++) {
    float a = (float(i) / float(N)) * 6.2831853;
    vec2 uvS = uvC + vec2(cos(a) * rpx.x, sin(a) * rpx.y);
    if (viewDistance(depthAt(uvS)) < dist * 0.9999) hit += 1.0;
  }
  if (viewDistance(depthAt(uvC)) < dist * 0.9999) hit += 1.0;
  vOcclusion = hit / float(N + 1);

  // Billboard: place the quad around the star's view-space centre, sized so
  // its radius is exactly uQuadRadiusPx pixels at that depth.
  float unitsPerPx = 2.0 * dist * uTanHalfFov / uViewportHeightPx;
  mv.xy += position.xy * (uQuadRadiusPx * unitsPerPx);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>

  // Fully hidden: collapse the quad off-screen so no core, halo or spikes stay.
  if (vOcclusion >= uFullOcclusion) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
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
uniform sampler2D uDepthTex;
uniform float uNear;
uniform float uFar;
uniform float uDepthFC;
uniform float uDepthReversed;
varying vec2 vUv;
varying float vOcclusion;
varying float vStarDistance;

float viewDistance(float d) {
  return uDepthReversed > 0.5 ? (uNear * uFar) / (d * (uFar - uNear) + uNear) : (exp2((2.0 * d) / uDepthFC) - 1.0);
}

void main() {
  // Per-pixel depth test against the opaque scene captured in uDepthTex: this
  // is what the hardware depth test used to do, now sampled from the texture
  // because the star pass runs after the depth buffer has been resolved away.
  float d = texelFetch(uDepthTex, ivec2(gl_FragCoord.xy), 0).r;
  if (viewDistance(d) < vStarDistance * 0.9999) discard;

  vec2 c = (vUv - 0.5) * 2.0;
  float dist = length(c) * uQuadRadiusPx;   // distance from center, in pixels
  float ang = atan(c.y, c.x);

  float e = uFlux / (1.0 + uFlux);       // Reinhard tone map

  // Core disk with a soft edge at the true angular radius.
  float core = 1.0 - smoothstep(uCoreRadiusPx * 0.75, uCoreRadiusPx, dist);

  // Glare halo: quadratic falloff from the core edge out to the glare radius.
  float gr = max(uGlareRadiusPx, uCoreRadiusPx + 1.0);
  float h = clamp(1.0 - (dist - uCoreRadiusPx) / (gr - uCoreRadiusPx), 0.0, 1.0);
  float halo = h * h;

  // Diffraction spikes: four rays (|cos 2θ| peaks), fading with distance.
  float spikeFn = pow(abs(cos(ang * 2.0)), 32.0);
  float spikeFall = clamp(1.0 - dist / gr, 0.0, 1.0);
  float spike = spikeFn * spikeFall * spikeFall * uSpikeStrength;

  // When the disk is partly covered, kill the part of the halo and spikes that
  // would otherwise shine in empty sky around the occluder's silhouette.
  float clear = 1.0 - clamp(vOcclusion, 0.0, 1.0);

  vec3 col = e * (core * uCoreColor + halo * 0.55 * uHaloColor * clear + spike * 0.9 * uHaloColor * clear);
  gl_FragColor = vec4(col, 1.0);
  #include <logdepthbuf_fragment>
}
`;

function fallbackDepthTexture(): THREE.DataTexture {
    // 1×1 far-plane depth (0 in reversed depth) so an unset source never hides stars.
    const texture = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
    texture.needsUpdate = true;
    return texture;
}

function starMaterial(depth: {
    texture: THREE.Texture;
    size: THREE.Vector2;
    near: number;
    far: number;
    fc: number;
    reversed: boolean;
}): THREE.ShaderMaterial {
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
            uViewportWidthPx: { value: 800 },
            uTanHalfFov: { value: Math.tan((30 * Math.PI) / 180) },
            uDepthTex: { value: depth.texture },
            uDepthSize: { value: depth.size.clone() },
            uNear: { value: depth.near },
            uFar: { value: depth.far },
            uDepthFC: { value: depth.fc },
            uDepthReversed: { value: depth.reversed ? 1 : 0 },
            uFullOcclusion: { value: FULL_OCCLUSION },
        },
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        // The hardware depth buffer no longer holds the scene when stars draw;
        // the fragment shader performs the depth test from uDepthTex instead.
        depthTest: false,
    });
}

// Visible disks for every star: screen-sized billboards at the true positions.
// The core subtends the true angular size while resolved, then holds a pixel
// footprint and fades by 1/d². A logarithmic glare halo and diffraction spikes
// grow with total flux, so nearby suns read as bright stars at any distance.
//
// Stars render after the opaque scene has been captured into a colour+depth
// target. The vertex shader probes that depth around the core; any occlusion
// fades the halo and spikes, and a fully covered star is collapsed entirely —
// so no glare shines in the empty sky around a planet or the ship.
export class StarView {
    private meshes = new Map<string, THREE.Mesh>();
    private geometry = new THREE.PlaneGeometry(2, 2);
    private fallbackDepth = fallbackDepthTexture();
    private depth = {
        texture: this.fallbackDepth as THREE.Texture,
        size: new THREE.Vector2(1, 1),
        near: 0.1,
        far: 1e15,
        fc: logDepthFC(1e15),
        reversed: true,
    };

    constructor(private scene: THREE.Scene) {}

    // Point the shaders at the opaque pass's depth texture. Called from the
    // SceneManager whenever the render target is created or resized.
    setDepthSource(
        texture: THREE.Texture,
        size: THREE.Vector2,
        near: number,
        far: number,
        reversed = true
    ): void {
        this.depth.texture = texture;
        this.depth.size.copy(size);
        this.depth.near = near;
        this.depth.far = far;
        this.depth.fc = logDepthFC(far);
        this.depth.reversed = reversed;
        (this.fallbackDepth.image.data as Uint8Array)[0] = reversed ? 0 : 255;
        this.fallbackDepth.needsUpdate = true;
        for (const mesh of this.meshes.values()) {
            this.applyDepth(mesh.material as THREE.ShaderMaterial);
        }
    }

    private applyDepth(material: THREE.ShaderMaterial): void {
        material.uniforms.uDepthTex.value = this.depth.texture;
        (material.uniforms.uDepthSize.value as THREE.Vector2).copy(this.depth.size);
        material.uniforms.uNear.value = this.depth.near;
        material.uniforms.uFar.value = this.depth.far;
        material.uniforms.uDepthFC.value = this.depth.fc;
        material.uniforms.uDepthReversed.value = this.depth.reversed ? 1 : 0;
    }

    update(
        game: Game,
        origin: Vec3,
        camera: THREE.PerspectiveCamera,
        viewportHeightPx: number,
        viewportWidthPx: number
    ): void {
        const tanHalfFov = 1 / camera.projectionMatrix.elements[5];
        const pxPerRad = viewportHeightPx / 2 / tanHalfFov;

        for (const b of game.fullWorld.bodies) {
            if (b.kind !== 'star') continue;
            let mesh = this.meshes.get(b.id);
            if (!mesh) {
                mesh = new THREE.Mesh(this.geometry, starMaterial(this.depth));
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
            u.uViewportWidthPx.value = viewportWidthPx;
            u.uTanHalfFov.value = tanHalfFov;

            // Colour from the star's temperature: the core is nearly white-hot,
            // the halo keeps the full spectral tint.
            const tint = planckColor(temperature);
            (u.uHaloColor.value as THREE.Color).setHex(tint);
            (u.uCoreColor.value as THREE.Color).setHex(tint).lerp(new THREE.Color(1, 1, 1), 0.5);
        }
    }
}
