import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bodyPosition, bodyVelocity } from '../sim/world';
import { sub, norm, type Vec3 } from '../sim/vec3';
import { elementsFromState } from '../sim/kepler';
import { bodyOrbitPath, orbitPath, pickBody } from '../render/orbitPath';
import { bodyColor } from '../render/appearance';
import { rotationQuat } from '../sim/rotation';
import { systemStar } from '../render/atmosphereView';
import type { Game } from '../game';
import type { Body } from '../sim/body';
import type { SurfaceMaterialProvider } from '../render/bodiesView';

export function createMapBodyMesh(
    body: Body,
    surfaces: SurfaceMaterialProvider
): THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial> {
    if (body.kind === 'star') {
        return new THREE.Mesh(
            new THREE.SphereGeometry(body.radius, 64, 32),
            new THREE.MeshStandardMaterial({
                color: bodyColor(body),
                emissive: bodyColor(body),
                emissiveIntensity: 2,
                roughness: 1,
            })
        );
    }
    return new THREE.Mesh(
        new THREE.SphereGeometry(body.radius, 64, 32),
        surfaces.material(body, 'sphere')
    );
}

interface BodyVisual {
    marker: THREE.Mesh;
    real: THREE.Mesh;
    label: THREE.Sprite;
}

function makeLabel(name: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.font = '24px monospace';
    ctx.fillStyle = '#9fb4cc';
    ctx.fillText(name, 4, 40);
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sprite.scale.set(1, 0.25, 1);
    return sprite;
}

export class Map3DView {
    private renderer: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    private camera: THREE.PerspectiveCamera;
    private controls: OrbitControls;
    private visuals = new Map<string, BodyVisual>();
    private orbitLines = new Map<string, THREE.Line>();
    private shipMesh: THREE.Mesh;
    private shipOrbit: THREE.Line | null = null;
    private targetRing: THREE.Mesh;
    private focusId = 'star1';
    private visible = false;
    private needsCameraReset = true;
    private lastShipOrbitMs = 0;
    private game: Game | null = null;
    private help: HTMLDivElement;
    private sun: THREE.DirectionalLight;

    constructor(
        container: HTMLElement,
        renderer: THREE.WebGLRenderer,
        private surfaces: SurfaceMaterialProvider
    ) {
        this.renderer = renderer;
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        const canvas = this.renderer.domElement;
        canvas.style.position = 'fixed';
        canvas.style.inset = '0';
        canvas.style.zIndex = '1';
        container.appendChild(canvas);

        this.scene.background = new THREE.Color(0x05070d);
        this.camera = new THREE.PerspectiveCamera(
            60,
            window.innerWidth / window.innerHeight,
            1,
            1e12
        );
        this.controls = new OrbitControls(this.camera, canvas);
        this.controls.enabled = false; // flight view owns the shared canvas first
        this.controls.enableDamping = true;
        this.controls.minDistance = 1e5;
        this.controls.maxDistance = 1e16;

        this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
        this.sun = new THREE.DirectionalLight(0xffffff, 1.5);
        this.scene.add(this.sun);
        this.scene.add(this.sun.target);

        this.shipMesh = new THREE.Mesh(
            new THREE.SphereGeometry(1, 12, 8),
            new THREE.MeshBasicMaterial({ color: 0x44ff88 })
        );
        this.scene.add(this.shipMesh);

        this.targetRing = new THREE.Mesh(
            new THREE.SphereGeometry(1, 16, 12),
            new THREE.MeshBasicMaterial({ color: 0x44ddff, wireframe: true })
        );
        this.targetRing.visible = false;
        this.scene.add(this.targetRing);

        this.help = document.createElement('div');
        this.help.style.cssText =
            'position:fixed;left:12px;bottom:12px;color:#8899aa;font:12px monospace;display:none;pointer-events:none;z-index:10';
        this.help.textContent =
            'map — drag rotate · wheel zoom · click target+ref · dblclick focus · ` auto ref · M return';
        container.appendChild(this.help);

        canvas.addEventListener('click', this.onClick);
        canvas.addEventListener('dblclick', this.onDblClick);
        window.addEventListener('resize', this.onResize);
    }

    private onResize = (): void => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    };

    setVisible(v: boolean): void {
        if (this.visible === v) {
            return;
        }

        this.visible = v;
        // Both views share one canvas, so enable only the active view's controls.
        // Otherwise wheel/gesture input drives the flight and map cameras at once.
        this.controls.enabled = v;
        this.help.style.display = v ? 'block' : 'none';
        if (v) {
            if (this.game) this.focusId = this.game.central.id;
            this.needsCameraReset = true;
        }
    }

    private visualFor(b: Body): BodyVisual {
        let v = this.visuals.get(b.id);
        if (!v) {
            const color = bodyColor(b);
            const marker = new THREE.Mesh(
                new THREE.SphereGeometry(1, 12, 8),
                new THREE.MeshBasicMaterial({ color })
            );
            const real = createMapBodyMesh(b, this.surfaces);
            const label = makeLabel(b.name);
            this.scene.add(marker, real, label);
            v = { marker, real, label };
            this.visuals.set(b.id, v);
        }
        return v;
    }

    private setVec(obj: THREE.Object3D, p: Vec3): void {
        obj.position.set(p.x, p.y, p.z);
    }

    update(game: Game): void {
        this.game = game;
        const world = game.fullWorld;
        const focus = world.byId.get(this.focusId)!;
        const focusPos = bodyPosition(world, focus.id, game.time);

        const star = systemStar(world, focus);
        const starPos = bodyPosition(world, star.id, game.time);
        const toStar = norm(sub(starPos, focusPos));
        this.sun.position.set(toStar.x * 1e7, toStar.y * 1e7, toStar.z * 1e7);
        this.sun.target.position.set(0, 0, 0);

        if (this.needsCameraReset) {
            const dir = norm({ x: 0.6, y: 0.8, z: 0.4 });
            const d = Math.max(focus.radius * 12, 1e6);
            this.camera.position.set(dir.x * d, dir.y * d, dir.z * d);
            this.controls.target.set(0, 0, 0);
            this.needsCameraReset = false;
        }
        this.controls.update();
        const dist = this.camera.position.length();
        this.camera.near = Math.max(1, dist / 10000);
        this.camera.far = dist * 1000;
        this.camera.updateProjectionMatrix();

        // Bodies + LOD
        for (const b of world.bodies) {
            const v = this.visualFor(b);
            if (b.kind !== 'star') v.real.material = this.surfaces.material(b, 'sphere');
            const p = sub(bodyPosition(world, b.id, game.time), focusPos);
            const camDist = this.camera.position.distanceTo(new THREE.Vector3(p.x, p.y, p.z));
            const markerScale = camDist * 0.012;
            const useReal = camDist / b.radius <= 50;
            v.marker.visible = !useReal;
            v.real.visible = useReal;
            v.marker.scale.setScalar(markerScale);
            this.setVec(v.marker, p);
            this.setVec(v.real, p);
            const q = rotationQuat(b.rotation, game.time);
            v.real.quaternion.set(q.x, q.y, q.z, q.w);
            this.setVec(v.label, p);
            v.label.scale.set(markerScale * 8, markerScale * 2, 1);
            v.label.position.set(p.x, p.y + markerScale * 2.5, p.z);

            // Orbit line
            if (b.orbit && b.parent) {
                const parent = world.byId.get(b.parent)!;
                let line = this.orbitLines.get(b.id);
                if (!line) {
                    const pts = bodyOrbitPath(b, parent.mu, 256);
                    const geo = new THREE.BufferGeometry().setFromPoints(
                        pts.map((q) => new THREE.Vector3(q.x, q.y, q.z))
                    );
                    line =
                        b.orbit.e < 1
                            ? new THREE.LineLoop(
                                  geo,
                                  new THREE.LineBasicMaterial({ color: 0x223044 })
                              )
                            : new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x223044 }));
                    this.orbitLines.set(b.id, line);
                    this.scene.add(line);
                }
                const parentRel = sub(bodyPosition(world, b.parent, game.time), focusPos);
                this.setVec(line, parentRel);
            }
        }

        // Ship
        const shipRel = sub(game.ship.r, focusPos);
        this.setVec(this.shipMesh, shipRel);
        const shipDist = this.camera.position.distanceTo(
            new THREE.Vector3(shipRel.x, shipRel.y, shipRel.z)
        );
        this.shipMesh.scale.setScalar(shipDist * 0.008);

        // Ship osculating orbit vs HUD reference
        if (performance.now() - this.lastShipOrbitMs > 500 || !this.shipOrbit) {
            this.lastShipOrbitMs = performance.now();
            const ref = game.hudRef();
            const refPos = bodyPosition(world, ref.id, game.time);
            const refVel = bodyVelocity(world, ref.id, game.time);
            const el = elementsFromState(
                sub(game.ship.r, refPos),
                sub(game.ship.v, refVel),
                ref.mu
            );
            const pts = orbitPath(el, 256);
            if (this.shipOrbit) {
                this.scene.remove(this.shipOrbit);
                this.shipOrbit.geometry.dispose();
                (this.shipOrbit.material as THREE.Material).dispose();
                this.shipOrbit = null;
            }
            if (pts.length > 1) {
                const geo = new THREE.BufferGeometry().setFromPoints(
                    pts.map((q) => new THREE.Vector3(q.x, q.y, q.z))
                );
                const mat = new THREE.LineDashedMaterial({
                    color: 0x44ff88,
                    dashSize: dist * 0.01,
                    gapSize: dist * 0.005,
                });
                this.shipOrbit = new THREE.Line(geo, mat);
                this.shipOrbit.computeLineDistances();
                this.scene.add(this.shipOrbit);
            }
        }
        if (this.shipOrbit) {
            const ref = game.hudRef();
            const refRel = sub(bodyPosition(world, ref.id, game.time), focusPos);
            this.setVec(this.shipOrbit, refRel);
        }

        // Target ring
        if (game.target) {
            const tp = sub(bodyPosition(world, game.target.id, game.time), focusPos);
            this.setVec(this.targetRing, tp);
            const td = this.camera.position.distanceTo(new THREE.Vector3(tp.x, tp.y, tp.z));
            this.targetRing.scale.setScalar(td * 0.02);
            this.targetRing.visible = true;
        } else {
            this.targetRing.visible = false;
        }

        this.renderer.render(this.scene, this.camera);
    }

    private screenPoints(): { body: Body; x: number; y: number }[] {
        if (!this.game) return [];
        const game = this.game;
        const focusPos = bodyPosition(game.fullWorld, this.focusId, game.time);
        const out: { body: Body; x: number; y: number }[] = [];
        for (const b of game.fullWorld.bodies) {
            const p = sub(bodyPosition(game.fullWorld, b.id, game.time), focusPos);
            const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
            if (v.z < -1 || v.z > 1) continue; // behind the camera or outside the depth range
            out.push({
                body: b,
                x: ((v.x + 1) / 2) * window.innerWidth,
                y: ((1 - v.y) / 2) * window.innerHeight,
            });
        }
        return out;
    }

    private onClick = (e: MouseEvent): void => {
        if (!this.visible || !this.game) return;
        const hit = pickBody(this.screenPoints(), e.clientX, e.clientY);
        if (hit) {
            this.game.target = hit;
            this.game.refBody = hit;
        }
    };

    private onDblClick = (e: MouseEvent): void => {
        if (!this.visible || !this.game) return;
        const hit = pickBody(this.screenPoints(), e.clientX, e.clientY);
        if (hit) {
            this.focusId = hit.id;
        }
    };

    dispose(): void {
        this.controls.dispose();
        this.renderer.domElement.removeEventListener('click', this.onClick);
        this.renderer.domElement.removeEventListener('dblclick', this.onDblClick);
        for (const v of this.visuals.values()) {
            v.marker.geometry.dispose();
            (v.marker.material as THREE.Material).dispose();
            v.real.geometry.dispose();
            (v.label.material as THREE.SpriteMaterial).map?.dispose();
            (v.label.material as THREE.Material).dispose();
        }
        for (const line of this.orbitLines.values()) {
            line.geometry.dispose();
            (line.material as THREE.Material).dispose();
        }
        this.shipMesh.geometry.dispose();
        (this.shipMesh.material as THREE.Material).dispose();
        this.targetRing.geometry.dispose();
        (this.targetRing.material as THREE.Material).dispose();
        if (this.shipOrbit) {
            this.shipOrbit.geometry.dispose();
            (this.shipOrbit.material as THREE.Material).dispose();
        }
        this.help.remove();
        window.removeEventListener('resize', this.onResize);
    }
}
