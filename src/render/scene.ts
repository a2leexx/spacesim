import * as THREE from 'three';
import { sub, norm, len, v3, scale, type Vec3 } from '../sim/vec3';
import { bodyPosition } from '../sim/world';
import type { Game } from '../game';
import { PlanetView } from './planetView';
import { ShipView } from './shipView';
import { Skybox } from './skybox';
import { StarView } from './starView';
import { BodiesView } from './bodiesView';
import { AtmosphereView, systemStar, starFade } from './atmosphereView';
import { SurfaceMaterialCache } from './SurfaceMaterialCache';
import { RapierDebugView } from './rapierDebugView';
import { OrbitCameraController } from './orbitCamera';
import { toRotating } from '../sim/rotation';
import { surfaceHeight } from '../sim/terrain/TerrainField';
import { SkyFillLight } from './SkyFillLight';
import { SunEclipse, type EclipseOccluder } from './SunEclipse';
import { PlanetHorizonOcclusion } from './PlanetHorizon';
import { AerialPerspective } from './AerialPerspective';
import { GpuFrameTimer } from './GpuFrameTimer';
import {
    DEFAULT_RENDER_SETTINGS,
    effectivePixelRatio,
    type RenderSettings,
} from './renderSettings';

const _drawingBufferSize = new THREE.Vector2();
// Time constant (seconds) for smoothly rotating the camera "up" toward its
// target orientation (radial near the surface, spin axis higher up).
const UP_SMOOTH_TAU = 1.2;
// Minimum height the camera keeps above the terrain surface (metres).
const CAM_CLEAR = 1;

export class SceneManager {
    private renderer: THREE.WebGLRenderer;
    private frameTimer: GpuFrameTimer;
    private scene: THREE.Scene;
    private starScene: THREE.Scene;
    private camera: THREE.PerspectiveCamera;
    private controls: OrbitCameraController;
    private sun: THREE.DirectionalLight;
    private planetView: PlanetView;
    private shipView: ShipView;
    private skybox: Skybox;
    private starView: StarView;
    private bodiesView: BodiesView;
    private atmosphereView: AtmosphereView;
    private rapierDebug: RapierDebugView;
    private surfaces: SurfaceMaterialCache;
    private skyFill = new SkyFillLight();
    private sunEclipse = new SunEclipse();
    private planetHorizon = new PlanetHorizonOcclusion();
    private aerialPerspective = new AerialPerspective();
    // The opaque scene is captured here so stars can read its depth before
    // drawing; the colour attachment is composited to the screen afterwards.
    private sceneTarget: THREE.WebGLRenderTarget;
    private compositeScene = new THREE.Scene();
    private compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    private compositeMaterial: THREE.ShaderMaterial;
    private lastFrameMs = 0;
    // Smoothed camera "up" direction, eased toward upTarget each frame. Seeded on
    // the first frame so it does not start from a wrong guess.
    private upCurrent: Vec3 | null = null;
    // State the camera clamp needs (planet-local height field).
    private currentCentral: Game['central'] | null = null;
    private currentPlanetRel: Vec3 | null = null;
    private currentTime = 0;

    private useReversedDepth = false;
    private renderSettings: RenderSettings;

    constructor(container: HTMLElement, settings: RenderSettings = DEFAULT_RENDER_SETTINGS) {
        this.renderSettings = settings;
        const clipControlSupported = supportsReversedDepthClipControl();
        this.renderer = new THREE.WebGLRenderer(
            clipControlSupported
                ? { antialias: true, reversedDepthBuffer: true }
                : { antialias: true, logarithmicDepthBuffer: true }
        );
        this.useReversedDepth = this.renderer.capabilities.reversedDepthBuffer;
        // Retina dpr=3 phone screens saturate GPU fill-rate; cap base ratio at 2 (dpr=2 desktops unchanged).
        this.renderer.setPixelRatio(
            effectivePixelRatio(this.renderSettings, window.devicePixelRatio)
        );
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        container.appendChild(this.renderer.domElement);
        this.frameTimer = new GpuFrameTimer(this.renderer.getContext() as WebGL2RenderingContext);

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x000000);
        this.starScene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(
            60,
            window.innerWidth / window.innerHeight,
            0.1,
            1e15
        );
        this.camera.position.set(30, 20, 30);

        this.controls = new OrbitCameraController(this.camera, this.renderer.domElement);
        this.controls.minDistance = 5;
        this.controls.maxDistance = 5000; // 5 km orbit radius cap
        this.controls.setDistance(40);
        // Keep the camera at least CAM_CLEAR above the terrain: if the orbit
        // places it below the surface, lift it along the radial direction. Uses
        // the same surfaceHeight field the terrain is built from.
        this.controls.clampPosition = (pos) => {
            const body = this.currentCentral;
            if (!body || !this.currentPlanetRel) return pos;
            const rel = {
                x: pos.x - this.currentPlanetRel.x,
                y: pos.y - this.currentPlanetRel.y,
                z: pos.z - this.currentPlanetRel.z,
            };
            const r = len(rel);
            if (r < 1e-6) return pos;
            const dir = scale(rel, 1 / r);
            const bodyDir = toRotating(dir, v3(0, 0, 0), body.rotation, this.currentTime).r;
            const h = surfaceHeight(body, scale(bodyDir, body.radius));
            const minR = body.radius + h + CAM_CLEAR;
            if (r >= minR) return pos;
            const lifted = scale(dir, minR);
            return new THREE.Vector3(
                lifted.x + this.currentPlanetRel.x,
                lifted.y + this.currentPlanetRel.y,
                lifted.z + this.currentPlanetRel.z
            );
        };

        this.sun = new THREE.DirectionalLight(0xffffff, 1.5);
        this.scene.add(this.sun);
        this.scene.add(this.sun.target);

        const surfaces = new SurfaceMaterialCache(
            this.renderer,
            1024,
            this.skyFill,
            this.planetHorizon,
            this.aerialPerspective
        );
        this.surfaces = surfaces;
        this.planetView = new PlanetView(
            this.scene,
            surfaces,
            this.renderer,
            this.skyFill,
            this.planetHorizon,
            this.aerialPerspective
        );
        this.shipView = new ShipView(this.scene, this.skyFill, this.sunEclipse);
        this.skybox = new Skybox(this.scene);
        this.starView = new StarView(this.starScene);
        this.bodiesView = new BodiesView(this.scene, surfaces);
        this.atmosphereView = new AtmosphereView(this.scene);
        this.rapierDebug = new RapierDebugView(this.scene);

        this.sceneTarget = this.createSceneTarget();
        this.compositeMaterial = new THREE.ShaderMaterial({
            uniforms: { uColor: { value: this.sceneTarget.texture } },
            vertexShader: /* glsl */ `
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: /* glsl */ `
                uniform sampler2D uColor;
                varying vec2 vUv;
                void main() {
                    // The target holds working-space (linear) colour, so convert
                    // to the renderer's output space here, matching what drawing
                    // directly to the canvas would have done.
                    gl_FragColor = sRGBTransferOETF(vec4(texture2D(uColor, vUv).rgb, 1.0));
                }
            `,
            depthTest: false,
            depthWrite: false,
        });
        this.compositeScene.add(
            new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial)
        );

        window.addEventListener('resize', this.onResize);
    }

    private createSceneTarget(): THREE.WebGLRenderTarget {
        const size = this.renderer.getDrawingBufferSize(_drawingBufferSize);
        const width = size.x;
        const height = size.y;
        const depthTexture = new THREE.DepthTexture(
            width,
            height,
            this.useReversedDepth ? THREE.FloatType : THREE.UnsignedIntType
        );
        const target = new THREE.WebGLRenderTarget(width, height, {
            // The opaque pass writes working-space (linear) colour; an 8-bit linear
            // buffer quantises dark space/terrain to zero. Half-float keeps it intact.
            type: THREE.HalfFloatType,
            depthTexture,
            depthBuffer: true,
            stencilBuffer: false,
        });
        // MSAA keeps terrain/body edges smooth; three resolves the multisampled
        // depth buffer into the depth texture, so the star probes still read it.
        target.samples = this.renderSettings.msaa;
        this.starView.setDepthSource(
            depthTexture,
            new THREE.Vector2(width, height),
            this.camera.near,
            this.camera.far,
            this.useReversedDepth
        );
        return target;
    }

    private onResize = (): void => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setPixelRatio(
            effectivePixelRatio(this.renderSettings, window.devicePixelRatio)
        );
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.sceneTarget.dispose();
        this.sceneTarget = this.createSceneTarget();
        (this.compositeMaterial.uniforms.uColor.value as THREE.Texture) = this.sceneTarget.texture;
    };

    applyRenderSettings(settings: RenderSettings): void {
        this.renderSettings = settings;
        this.onResize();
    }

    render(game: Game): void {
        this.frameTimer.begin();
        const planetPos = bodyPosition(game.fullWorld, game.central.id, game.time);
        const shipWorld = game.ship.r; // already inertial; floating origin at the ship
        const origin = shipWorld;

        this.surfaces.update();
        this.planetView.update(game, planetPos, origin);
        this.shipView.update(game.ship, shipWorld, origin);
        this.bodiesView.update(game, origin);

        const star = systemStar(game.fullWorld, game.central);
        const starPos = bodyPosition(game.fullWorld, star.id, game.time);
        // When the central body IS the system star, starPos == planetPos and the
        // direction is undefined (norm → NaN, which poisons the atmosphere shader).
        const toStarDelta = sub(starPos, planetPos);
        const sunDir = len(toStarDelta) > 1e-6 ? norm(toStarDelta) : v3(0, 1, 0);
        this.atmosphereView.update(game, planetPos, origin, sunDir);
        this.rapierDebug.update(game, origin);

        const alt = len(sub(shipWorld, planetPos)) - game.central.radius;
        this.skybox.update(starFade(game.central.atmosphere, alt));

        // Camera clamp needs the planet-local height field for this frame.
        this.currentCentral = game.central;
        this.currentPlanetRel = sub(planetPos, origin);
        this.currentTime = game.time;

        // DirectionalLight shines position → target, so position must lie on the
        // star's side of the ship, otherwise the lit hemisphere faces away from it.
        const toStar = norm(sub(starPos, shipWorld));
        this.sun.position.set(toStar.x * 1e7, toStar.y * 1e7, toStar.z * 1e7);
        this.sun.target.position.set(0, 0, 0);

        // Only the active view's controls may react to input: both views share the
        // same canvas, so leaving both enabled made wheel/gesture zoom drive both
        // cameras at once. Disable flight controls in map mode and skip their
        // update so map input cannot leak into the flight camera.
        const flightActive = game.view !== 'map';
        this.controls.enabled = flightActive;
        if (flightActive) {
            const now = performance.now();
            const dt = this.lastFrameMs ? Math.min((now - this.lastFrameMs) / 1000, 0.1) : 1 / 60;
            this.lastFrameMs = now;
            // Camera "up": radial normal near the surface, the dominant body's
            // spin axis once past half its radius. The switch is smoothed in time
            // so it eases over instead of snapping.
            const planetRel = sub(planetPos, origin);
            const radial = len(planetRel) > 1e-6 ? norm(scale(planetRel, -1)) : v3(0, 1, 0);
            this.skyFill.update(game.central, alt, toStar, radial);
            const starDistance = len(sub(starPos, planetPos));
            const starAngular = Math.asin(Math.min(1, star.radius / Math.max(starDistance, 1)));
            this.planetHorizon.update(planetRel, game.central.radius, toStar, starAngular);
            const occluders: EclipseOccluder[] = [];
            for (const body of game.fullWorld.bodies) {
                if (body.kind === 'star') continue;
                occluders.push({
                    position: bodyPosition(game.fullWorld, body.id, game.time),
                    radius: body.radius,
                });
            }
            this.sunEclipse.update(shipWorld, starPos, star.radius, occluders);
            const target = this.targetUp(game, radial, alt);
            if (this.upCurrent === null) this.upCurrent = target;
            else this.smoothUp(target, dt);
            this.controls.update(dt, v3(0, 0, 0), this.upCurrent!);
            this.aerialPerspective.update(
                game.central,
                planetRel,
                toStar,
                this.camera.position,
                starAngular
            );
            this.renderView(game, origin);
        }
        this.frameTimer.end();
        this.frameTimer.collect();
    }

    // Desired camera up: radial below half the body radius, the body spin axis
    // above it.
    private targetUp(game: Game, radial: Vec3, alt: number): Vec3 {
        if (alt > game.central.radius * 0.5) return norm(game.central.rotation.axis);
        return radial;
    }

    // Rotate upCurrent toward `target` with an exponential time constant, so the
    // "up" eases over smoothly rather than switching abruptly.
    private smoothUp(target: Vec3, dt: number): void {
        const cur = this.upCurrent!;
        const a = 1 - Math.exp(-dt / UP_SMOOTH_TAU);
        const x = cur.x + (target.x - cur.x) * a;
        const y = cur.y + (target.y - cur.y) * a;
        const z = cur.z + (target.z - cur.z) * a;
        const l = Math.hypot(x, y, z) || 1;
        this.upCurrent = v3(x / l, y / l, z / l);
    }

    // Opaque scene → colour+depth target, composite its colour to the screen,
    // then stars on top with their shaders reading the target's depth.
    private renderView(game: Game, origin: Vec3): void {
        this.renderer.setRenderTarget(this.sceneTarget);
        this.renderer.render(this.scene, this.camera);
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.compositeScene, this.compositeCamera);

        const px = this.renderer.getDrawingBufferSize(_drawingBufferSize);
        this.starView.update(game, origin, this.camera, px.y, px.x);
        // Stars are additive on top of the composited frame; the implicit clear
        // of render() would wipe it, so turn autoClear off for this pass.
        const autoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.renderer.render(this.starScene, this.camera);
        this.renderer.autoClear = autoClear;
    }

    gpuFrameTimer(): GpuFrameTimer {
        return this.frameTimer;
    }

    surfaceMaterials(): SurfaceMaterialCache {
        return this.surfaces;
    }

    mapRenderer(): THREE.WebGLRenderer {
        return this.renderer;
    }
}

function supportsReversedDepthClipControl(): boolean {
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return false;
    const supported = probe.getExtension('EXT_clip_control') !== null;
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    return supported;
}
