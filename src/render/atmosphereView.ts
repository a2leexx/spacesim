import * as THREE from 'three';
import { sub, len, type Vec3 } from '../sim/vec3';
import { density } from '../sim/atmosphere';
import type { Body, Atmosphere } from '../sim/body';
import type { World } from '../sim/world';
import type { Game } from '../game';

// Root star of a body's system (walk up the parent chain).
export function systemStar(world: World, body: Body): Body {
    let b = body;
    while (b.kind !== 'star' && b.parent !== null) b = world.byId.get(b.parent)!;
    return b;
}

export function shellRadius(body: Body): number {
    return body.radius + (body.atmosphere?.top ?? 0);
}

// Skybox star visibility: 1 in space, 0 under a dense sky. Tracks the air
// column above the observer (density/rho0), with a contrast factor so stars
// vanish before the sky fully darkens.
export function starFade(atm: Atmosphere | null, altitude: number): number {
    if (!atm) return 1;
    return 1 - Math.min(1, (3 * density(atm, altitude)) / atm.rho0);
}

export function atmosphereVisible(distance: number, shellR: number): boolean {
    return distance < 100 * shellR;
}

// Single-scattering Rayleigh + Mie (GPU Gems 2 / scratchapixel), raymarched in
// planet-local space. BackSide shell + analytic ray-sphere clipping works both
// from inside (blue sky, sunset) and outside (limb glow). Depth-tested against
// the opaque scene (but never writing depth): the far shell wall fails behind
// the ship/terrain, so the glow cannot shine through them. From orbit only the
// limb ring survives — the disk haze would need a depth-aware post composite.
const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vWorldPos;
uniform vec3 uCenter;
uniform vec3 uSunDir;
uniform vec3 uBetaR;
uniform vec3 uBetaM;
uniform float uPlanetR;
uniform float uAtmR;
uniform float uHr;
uniform float uMieG;
uniform float uSunIntensity;

const int VIEW_SAMPLES = 12;
const int LIGHT_SAMPLES = 4;
const float PI = 3.141592653589793;

vec2 raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}

void main() {
  vec3 ro = cameraPosition - uCenter;
  vec3 rd = normalize(vWorldPos - cameraPosition);
  vec2 atm = raySphere(ro, rd, uAtmR);
  if (atm.y < 0.0) discard;
  float tStart = max(atm.x, 0.0);
  float tEnd = atm.y;
  vec2 ground = raySphere(ro, rd, uPlanetR);
  if (ground.x > 0.0) tEnd = min(tEnd, ground.x);
  if (tEnd <= tStart) discard;

  float segLen = (tEnd - tStart) / float(VIEW_SAMPLES);
  float invHr = 1.0 / uHr;
  float pr2 = uPlanetR * uPlanetR;
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  float odR = 0.0;
  float odM = 0.0;

  for (int i = 0; i < VIEW_SAMPLES; i++) {
    vec3 p = ro + rd * (tStart + (float(i) + 0.5) * segLen);
    float h = max(length(p) - uPlanetR, 0.0);
    // Mie scale height is H/4: exp(-4x) == (exp(-x))^4 (one exp instead of two).
    float er = exp(-h * invHr);
    float er2 = er * er;
    float dR = er * segLen;
    float dM = er2 * er2 * segLen;
    odR += dR;
    odM += dM;

    // Unit sun direction: ray from p enters the planet sphere iff its closest
    // approach lies ahead (b < 0) and perpendicular distance squared <= R^2.
    float bSun = dot(p, uSunDir);
    if (bSun < 0.0 && dot(p, p) - bSun * bSun <= pr2) continue;
    vec2 la = raySphere(p, uSunDir, uAtmR);
    float lSeg = la.y / float(LIGHT_SAMPLES);
    float lodR = 0.0;
    float lodM = 0.0;
    for (int j = 0; j < LIGHT_SAMPLES; j++) {
      vec3 lp = p + uSunDir * ((float(j) + 0.5) * lSeg);
      float lh = max(length(lp) - uPlanetR, 0.0);
      float el = exp(-lh * invHr);
      float el2 = el * el;
      lodR += el * lSeg;
      lodM += el2 * el2 * lSeg;
    }
    vec3 tau = uBetaR * (odR + lodR) + uBetaM * 1.1 * (odM + lodM);
    vec3 att = exp(-tau);
    sumR += att * dR;
    sumM += att * dM;
  }

  float mu = dot(rd, uSunDir);
  float phR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float g = uMieG;
  float mieDen = max(1.0 + g * g - 2.0 * g * mu, 0.0);
  float phM = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) /
    ((2.0 + g * g) * mieDen * sqrt(mieDen));
  vec3 color = uSunIntensity * (sumR * uBetaR * phR + sumM * uBetaM * phM);
  // This material predates the opaque pass being captured into a linear render
  // target; its colour was tuned as final sRGB and drawn straight to the canvas.
  // Now the composite encodes the whole frame, so linearise here to keep the sky
  // looking exactly as before instead of being gamma-encoded twice.
  color = pow(max(color, vec3(0.0)), vec3(2.2));
  gl_FragColor = vec4(color, 1.0);
  #include <logdepthbuf_fragment>
}
`;

// Earth-like vertical optical depths kept at the compressed scale height:
// betaR * H matches Earth's (0.046, 0.108, 0.265); Mie H = H/4.
export function atmosphereScatteringColors(atm: Atmosphere) {
    const rs = atm.rayleighBetaScale ?? [1, 1, 1];
    const ms = atm.mieBetaScale ?? [1, 1, 1];
    const k = 8000 / atm.H;
    return {
        betaR: [5.8e-6 * k * rs[0], 13.5e-6 * k * rs[1], 33.1e-6 * k * rs[2]] as [
            number,
            number,
            number,
        ],
        betaM: [20e-6 * ms[0], 20e-6 * ms[1], 20e-6 * ms[2]] as [number, number, number],
        mieG: atm.mieG ?? 0.76,
    };
}

function scatteringUniforms(atm: Atmosphere) {
    const colors = atmosphereScatteringColors(atm);
    return {
        uCenter: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uBetaR: { value: new THREE.Vector3(...colors.betaR) },
        uBetaM: { value: new THREE.Vector3(...colors.betaM) },
        uPlanetR: { value: 0 },
        uAtmR: { value: 0 },
        uHr: { value: atm.H },
        uMieG: { value: colors.mieG },
        uSunIntensity: { value: 20 },
    };
}

export class AtmosphereView {
    private mesh: THREE.Mesh;
    private uniforms = scatteringUniforms({ rho0: 1, H: 5000, top: 100000 });
    private atmBodyId: string | null = null;

    constructor(private scene: THREE.Scene) {
        const mat = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
            side: THREE.BackSide,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
        });
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
        this.mesh.renderOrder = 10;
        this.mesh.visible = false;
        this.scene.add(this.mesh);
    }

    update(game: Game, planetPos: Vec3, origin: Vec3, sunDir: Vec3): void {
        const body = game.central;
        const atm = body.atmosphere;
        const offset = sub(planetPos, origin);
        const dist = len(sub(game.ship.r, planetPos));
        if (!atm || !atmosphereVisible(dist, shellRadius(body))) {
            this.mesh.visible = false;
            return;
        }
        if (this.atmBodyId !== body.id) {
            this.atmBodyId = body.id;
            const colors = atmosphereScatteringColors(atm);
            this.uniforms.uBetaR.value.set(...colors.betaR);
            this.uniforms.uBetaM.value.set(...colors.betaM);
            this.uniforms.uMieG.value = colors.mieG;
            this.uniforms.uHr.value = atm.H;
        }
        const r = shellRadius(body);
        this.mesh.visible = true;
        this.mesh.position.set(offset.x, offset.y, offset.z);
        this.mesh.scale.set(r, r, r);
        this.uniforms.uCenter.value.set(offset.x, offset.y, offset.z);
        this.uniforms.uPlanetR.value = body.radius;
        this.uniforms.uAtmR.value = r;
        this.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
    }
}
