import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bodyPosition, type World } from '../sim/world';
import { add, sub, type Vec3 } from '../sim/vec3';
import {
    bodyOrbitPath,
    pickBody,
    pickTrajectoryTime,
    trajectorySampleRelativeTo,
} from '../render/orbitPath';
import { bodyColor } from '../render/appearance';
import { rotationQuat } from '../sim/rotation';
import { systemStar } from '../render/atmosphereView';
import { type CoastForecast, type ManeuverForecast } from '../sim/maneuver';
import { shiftedNodeTimeForOrbits } from './maneuverTime';
import { ForecastWorkerClient } from '../workers/forecastWorkerClient';
import type { ForecastResponse } from '../workers/forecastWorkerCore';
import type { TrajectorySample } from '../sim/integrator';
import { ManeuverPanel, type ManeuverAxis } from './maneuverPanel';
import { ApproachPanel, type ApproachRowView } from './approachPanel';
import { findClosestApproaches, type ClosestApproach } from '../sim/closestApproach';
import type { Game, ManeuverInfo } from '../game';
import type { Body } from '../sim/body';
import type { SurfaceMaterialProvider } from '../render/bodiesView';

const COAST_REFRESH_MS = 1000;
const AXIS_DEFS: { axis: ManeuverAxis; color: number }[] = [
    { axis: 'prograde', color: 0x65e08a },
    { axis: 'normal', color: 0x6bb6ff },
    { axis: 'radial', color: 0xffb454 },
];
const HANDLE_HIT_PX = 26;
const TOUCH_HANDLE_HIT_PX = 36;
const MOUSE_TAP_SLOP_PX = 4;
const TOUCH_TAP_SLOP_PX = 12;
const CLICK_SUPPRESS_WINDOW_MS = 350;

export function tapSlopForPointer(pointerType: string): number {
    return pointerType === 'touch' ? TOUCH_TAP_SLOP_PX : MOUSE_TAP_SLOP_PX;
}

export function isTouchDoubleTap(
    prev: { x: number; y: number; t: number } | null,
    x: number,
    y: number,
    t: number,
    maxDelayMs = 300,
    maxDistPx = 24
): boolean {
    if (!prev) return false;
    return (
        t - prev.t >= 0 &&
        t - prev.t <= maxDelayMs &&
        Math.hypot(x - prev.x, y - prev.y) <= maxDistPx
    );
}

const DESKTOP_MAP_HELP =
    'map — drag rotate · wheel zoom · click body target/ref · click empty clear target/ref · click orbit node · drag handles Δv · dblclick focus · ` clear target/ref · M return';
const TOUCH_MAP_HELP =
    'drag rotate · pinch zoom · tap body target/ref · tap line node · dbl-tap body focus';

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

interface ApproachVisual {
    marker: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
    label: THREE.Sprite;
    approach: ClosestApproach;
    kind: 'coast' | 'maneuver';
}

interface DragState {
    axis: ManeuverAxis;
    pointerId: number;
    startX: number;
    startY: number;
    startValue: number;
    axisScreenX: number;
    axisScreenY: number;
    dvPerPx: number;
    moved: boolean;
    pointerType: string;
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
    private coastForecast: CoastForecast | null = null;
    private coastRefId = '';
    private coastLastRefreshMs = 0;
    private coastApproaches: ClosestApproach[] = [];
    private coastForecastClient = new ForecastWorkerClient('coast', (response) =>
        this.onCoastForecast(response)
    );
    private coastTagCounter = 0;
    private latestCoastTag = '';
    private pendingCoastKey: string | null = null;
    private coastRequestRefId = '';
    private maneuverApproaches: ClosestApproach[] = [];
    private maneuverApproachesRef: ManeuverForecast | null = null;
    private frameChoice = 'hud';
    private approachBodyFilter: string | null = null;
    private forecastHorizonDuration: number | null = null;
    private selectedApproachKey: string | null = null;
    private approachVisuals = new Map<string, ApproachVisual>();
    private approachMarkersGroup = new THREE.Group();
    private maneuverPath: THREE.Line | null = null;
    private maneuverForecastRef: ManeuverForecast | null = null;
    private maneuverPathFrameId = '';
    private nodeMarker: THREE.Mesh;
    private handlesGroup = new THREE.Group();
    private axisLines = new Map<ManeuverAxis, THREE.Line>();
    private handleKnobs: { axis: ManeuverAxis; sign: 1 | -1; mesh: THREE.Mesh }[] = [];
    private panel: ManeuverPanel;
    private approachPanel: ApproachPanel;
    private drag: DragState | null = null;
    private pressStart: {
        x: number;
        y: number;
        pointerId: number;
        pointerType: string;
    } | null = null;
    private activePointers = new Set<number>();
    private lastTouchTap: { x: number; y: number; t: number } | null = null;
    private gestureWasMulti = false;
    private suppressClickUntil = 0;
    private targetRing: THREE.Mesh;
    private focusId = 'star1';
    private resetFocusOnShow = false;
    private visible = false;
    private needsCameraReset = true;
    private game: Game | null = null;
    private help: HTMLDivElement;
    private sun: THREE.DirectionalLight;

    constructor(
        container: HTMLElement,
        renderer: THREE.WebGLRenderer,
        private surfaces: SurfaceMaterialProvider
    ) {
        this.renderer = renderer;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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

        this.nodeMarker = new THREE.Mesh(
            new THREE.SphereGeometry(1, 12, 8),
            new THREE.MeshBasicMaterial({ color: 0xffdd66 })
        );
        this.nodeMarker.visible = false;
        this.scene.add(this.nodeMarker);

        this.scene.add(this.handlesGroup);
        for (const def of AXIS_DEFS) {
            const line = new THREE.Line(
                new THREE.BufferGeometry(),
                new THREE.LineBasicMaterial({ color: def.color })
            );
            this.handlesGroup.add(line);
            this.axisLines.set(def.axis, line);
            for (const sign of [1, -1] as const) {
                const mesh = new THREE.Mesh(
                    new THREE.SphereGeometry(1, 10, 8),
                    new THREE.MeshBasicMaterial({ color: def.color })
                );
                this.handlesGroup.add(mesh);
                this.handleKnobs.push({ axis: def.axis, sign, mesh });
            }
        }
        this.handlesGroup.visible = false;
        this.scene.add(this.approachMarkersGroup);

        this.panel = new ManeuverPanel(container, {
            adjust: (axis, delta) => {
                if (!this.game || !this.game.maneuver || this.game.maneuverExecuting) return;
                this.game.maneuver[axis] += delta;
            },
            shiftTime: (orbits) => {
                const g = this.game;
                const m = g?.maneuver;
                if (!g || !m || g.maneuverExecuting) return;
                m.time = shiftedNodeTimeForOrbits(
                    g.fullWorld,
                    g.ship,
                    m.refBodyId,
                    m.time,
                    g.time,
                    orbits
                );
            },
            execute: () => {
                this.game?.executeManeuver();
            },
            cancel: () => {
                this.game?.cancelManeuver();
            },
            remove: () => {
                this.game?.clearManeuver();
            },
        });

        this.approachPanel = new ApproachPanel(container, this.panel.element, {
            onFrameChange: (choice) => {
                this.frameChoice = choice;
            },
            onBodyFilterChange: (bodyId) => {
                this.approachBodyFilter = bodyId;
                this.selectedApproachKey = null;
            },
            onHorizonChange: (duration) => {
                this.forecastHorizonDuration = duration;
                this.coastLastRefreshMs = -Infinity;
                this.game?.setForecastHorizonDuration(duration);
            },
            onSelect: (key) => {
                this.selectedApproachKey = this.selectedApproachKey === key ? null : key;
            },
        });

        this.help = document.createElement('div');
        this.help.className = 'map-help';
        this.help.style.display = 'none';
        this.help.textContent = DESKTOP_MAP_HELP;
        container.appendChild(this.help);

        canvas.addEventListener('click', this.onClick);
        canvas.addEventListener('dblclick', this.onDblClick);
        canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true });
        window.addEventListener('pointermove', this.onPointerMove);
        window.addEventListener('pointerup', this.onPointerUp);
        window.addEventListener('pointercancel', this.onPointerUp);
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
            const coarse =
                typeof window.matchMedia === 'function' &&
                window.matchMedia('(pointer: coarse)').matches;
            this.help.textContent = coarse ? TOUCH_MAP_HELP : DESKTOP_MAP_HELP;
        }
        this.approachPanel.setVisible(v);
        if (v) {
            // Start map view on touch with slim collapsed pills so the map is
            // immediately visible; headers expand either card on tap.
            const coarse =
                typeof window.matchMedia === 'function' &&
                window.matchMedia('(pointer: coarse)').matches;
            this.approachPanel.setCollapsed(coarse);
            this.panel.setCollapsed(coarse);
        }
        this.approachMarkersGroup.visible = v;
        if (!v) {
            this.endDrag();
            this.pressStart = null;
            this.activePointers.clear();
            this.gestureWasMulti = false;
            this.lastTouchTap = null;
            this.panel.update(null, '');
        }
        if (v) {
            this.resetFocusOnShow = true;
            this.needsCameraReset = true;
            this.coastLastRefreshMs = -Infinity;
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

    private disposeLine(line: THREE.Line | null): void {
        if (!line) return;
        this.scene.remove(line);
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
    }

    private buildPathLine(
        samples: TrajectorySample[],
        world: World,
        refId: string,
        color: number,
        dashed: boolean
    ): THREE.Line | null {
        if (samples.length < 2) return null;
        const pts = samples.map((s) => {
            const q = trajectorySampleRelativeTo(world, refId, s);
            return new THREE.Vector3(q.x, q.y, q.z);
        });
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        if (dashed) {
            const dist = this.camera.position.length();
            const line = new THREE.Line(
                geo,
                new THREE.LineDashedMaterial({
                    color,
                    dashSize: dist * 0.01,
                    gapSize: dist * 0.005,
                })
            );
            line.computeLineDistances();
            return line;
        }
        return new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
    }

    private refreshCoast(game: Game, refId: string, nowMs: number): void {
        const refChanged = this.coastRefId !== refId;
        const key = `${refId}|${this.forecastHorizonDuration ?? 'auto'}`;
        if (!refChanged && this.pendingCoastKey === key) return;
        if (!refChanged && nowMs - this.coastLastRefreshMs < COAST_REFRESH_MS) {
            return;
        }
        this.coastLastRefreshMs = nowMs;
        this.coastRefId = refId;
        this.coastRequestRefId = refId;
        this.pendingCoastKey = key;
        const tag = `${++this.coastTagCounter}:${key}`;
        this.latestCoastTag = tag;
        this.coastForecastClient.request({
            tag,
            signature: key,
            bodies: game.fullWorld.bodies,
            epoch: game.fullWorld.epoch,
            t0: game.time,
            ship: game.ship,
            refBodyId: refId,
            horizonDuration: this.forecastHorizonDuration,
        });
    }

    private onCoastForecast(response: ForecastResponse): void {
        if (
            response.kind !== 'coast' ||
            response.tag !== this.latestCoastTag ||
            this.coastRequestRefId !== this.coastRefId
        ) {
            return;
        }
        this.pendingCoastKey = null;
        const game = this.game;
        if (!game) return;
        const world = game.fullWorld;
        const forecast = response.coast;
        if (!forecast || forecast.samples.length < 2) {
            this.coastForecast = null;
            this.coastApproaches = [];
            this.disposeLine(this.shipOrbit);
            this.shipOrbit = null;
            return;
        }
        this.coastForecast = forecast;
        this.coastApproaches = findClosestApproaches(world, forecast.samples);
        this.disposeLine(this.shipOrbit);
        this.shipOrbit = this.buildPathLine(
            forecast.samples,
            world,
            this.coastRefId,
            0x44ff88,
            true
        );
        if (this.shipOrbit) this.scene.add(this.shipOrbit);
    }

    private refreshManeuverPath(info: ManeuverInfo, world: World, displayRefId: string): void {
        const forecast = info.forecast;
        if (this.maneuverForecastRef === forecast && this.maneuverPathFrameId === displayRefId) {
            return;
        }
        this.maneuverForecastRef = forecast;
        this.maneuverPathFrameId = displayRefId;
        this.disposeLine(this.maneuverPath);
        this.maneuverPath = null;
        if (forecast.burnDirection && forecast.dv > 1e-6) {
            const afterBurnStart = forecast.samples.filter((s) => s.t >= forecast.burnStart - 1e-6);
            this.maneuverPath = this.buildPathLine(
                afterBurnStart,
                world,
                displayRefId,
                0xffa040,
                false
            );
            if (this.maneuverPath) this.scene.add(this.maneuverPath);
        }
        for (const def of AXIS_DEFS) {
            const line = this.axisLines.get(def.axis)!;
            const dir = forecast.basis[def.axis];
            const geo = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-dir.x, -dir.y, -dir.z),
                new THREE.Vector3(dir.x, dir.y, dir.z),
            ]);
            line.geometry.dispose();
            line.geometry = geo;
        }
    }

    private updateManeuverVisuals(
        info: ManeuverInfo | null,
        world: World,
        time: number,
        focusPos: Vec3,
        displayRefId: string
    ): void {
        if (!info) {
            this.nodeMarker.visible = false;
            this.handlesGroup.visible = false;
            this.disposeLine(this.maneuverPath);
            this.maneuverPath = null;
            this.maneuverForecastRef = null;
            this.maneuverPathFrameId = '';
            return;
        }
        this.refreshManeuverPath(info, world, displayRefId);
        const f = info.forecast;
        const refRel = sub(bodyPosition(world, displayRefId, time), focusPos);
        if (this.maneuverPath) {
            this.setVec(this.maneuverPath, refRel);
        }

        const nodeLocal = sub(f.nodeWorld, bodyPosition(world, displayRefId, info.node.time));
        const nodePos = add(refRel, nodeLocal);
        const nodeDist = this.camera.position.distanceTo(
            new THREE.Vector3(nodePos.x, nodePos.y, nodePos.z)
        );
        const scale = Math.max(nodeDist, 1);
        const handleLength = scale * 0.045;
        const markerScale = scale * 0.012;
        const knobScale = scale * 0.009;

        this.nodeMarker.visible = true;
        this.setVec(this.nodeMarker, nodePos);
        this.nodeMarker.scale.setScalar(markerScale);

        this.handlesGroup.visible = !info.executing;
        for (const def of AXIS_DEFS) {
            const line = this.axisLines.get(def.axis)!;
            line.visible = !info.executing;
            this.setVec(line, nodePos);
            line.scale.setScalar(handleLength);
        }
        for (const knob of this.handleKnobs) {
            const dir = f.basis[knob.axis];
            const p = {
                x: nodePos.x + dir.x * handleLength * knob.sign,
                y: nodePos.y + dir.y * handleLength * knob.sign,
                z: nodePos.z + dir.z * handleLength * knob.sign,
            };
            knob.mesh.visible = !info.executing;
            this.setVec(knob.mesh, p);
            knob.mesh.scale.setScalar(knobScale);
        }
    }

    private resolveDisplayRef(game: Game): Body {
        if (this.frameChoice === 'target') return game.target ?? game.hudRef();
        if (this.frameChoice !== 'hud') {
            return game.fullWorld.byId.get(this.frameChoice) ?? game.hudRef();
        }
        return game.hudRef();
    }

    private updateApproachOverlays(
        game: Game,
        displayRef: Body,
        focusPos: Vec3,
        info: ManeuverInfo | null
    ): void {
        const world = game.fullWorld;
        const filter = (list: ClosestApproach[]): ClosestApproach[] =>
            this.approachBodyFilter
                ? list.filter((a) => a.bodyId === this.approachBodyFilter)
                : list;
        const coast = filter(this.coastApproaches);
        const maneuver = info ? filter(this.maneuverApproaches) : null;

        const desired = new Map<
            string,
            { approach: ClosestApproach; kind: 'coast' | 'maneuver' }
        >();
        for (const approach of coast) {
            desired.set(`coast:${approach.bodyId}`, { approach, kind: 'coast' });
        }
        for (const approach of maneuver ?? []) {
            desired.set(`maneuver:${approach.bodyId}`, { approach, kind: 'maneuver' });
        }

        for (const [key, visual] of this.approachVisuals) {
            if (desired.has(key)) continue;
            this.approachMarkersGroup.remove(visual.marker, visual.label);
            visual.marker.geometry.dispose();
            visual.marker.material.dispose();
            (visual.label.material as THREE.SpriteMaterial).map?.dispose();
            visual.label.material.dispose();
            this.approachVisuals.delete(key);
        }

        const refPosNow = bodyPosition(world, displayRef.id, game.time);
        const refRelNow = sub(refPosNow, focusPos);
        for (const [key, entry] of desired) {
            let visual = this.approachVisuals.get(key);
            if (!visual) {
                const color = entry.kind === 'coast' ? 0x44ff88 : 0xffa040;
                const marker = new THREE.Mesh(
                    new THREE.SphereGeometry(1, 12, 8),
                    new THREE.MeshBasicMaterial({ color, wireframe: entry.kind === 'coast' })
                );
                const name = world.byId.get(entry.approach.bodyId)?.name ?? entry.approach.bodyId;
                const label = makeLabel(name);
                this.approachMarkersGroup.add(marker, label);
                visual = { marker, label, approach: entry.approach, kind: entry.kind };
                this.approachVisuals.set(key, visual);
            }
            visual.approach = entry.approach;
            const offsetAtEpoch = sub(
                entry.approach.position,
                bodyPosition(world, displayRef.id, entry.approach.time)
            );
            const pos = add(refRelNow, offsetAtEpoch);
            const p = new THREE.Vector3(pos.x, pos.y, pos.z);
            const camDist = this.camera.position.distanceTo(p);
            const baseScale = camDist * 0.007;
            const s = key === this.selectedApproachKey ? baseScale * 1.8 : baseScale;
            visual.marker.scale.setScalar(s);
            this.setVec(visual.marker, pos);
            visual.label.scale.set(s * 8, s * 2, 1);
            visual.label.position.set(pos.x + s * 4, pos.y + s * 2, pos.z);
        }

        const toRow = (kind: 'coast' | 'maneuver', a: ClosestApproach): ApproachRowView => ({
            key: `${kind}:${a.bodyId}`,
            name: world.byId.get(a.bodyId)?.name ?? a.bodyId,
            altitude: a.altitude,
            timeUntil: a.time - game.time,
            relativeSpeed: a.relativeSpeed,
        });
        this.approachPanel.update(
            world.bodies.map((b) => ({ id: b.id, name: b.name })),
            game.target !== null,
            this.frameChoice,
            this.approachBodyFilter,
            coast.map((a) => toRow('coast', a)),
            maneuver ? maneuver.map((a) => toRow('maneuver', a)) : null,
            this.selectedApproachKey,
            Boolean(this.coastForecast?.truncated || info?.forecast.truncated)
        );
    }

    private clearApproachVisuals(): void {
        for (const visual of this.approachVisuals.values()) {
            this.approachMarkersGroup.remove(visual.marker, visual.label);
            visual.marker.geometry.dispose();
            visual.marker.material.dispose();
            (visual.label.material as THREE.SpriteMaterial).map?.dispose();
            visual.label.material.dispose();
        }
        this.approachVisuals.clear();
    }

    update(game: Game): void {
        this.game = game;
        if (this.resetFocusOnShow) {
            this.focusId = game.central.id;
            this.resetFocusOnShow = false;
        }
        const world = game.fullWorld;
        const focus = world.byId.get(this.focusId)!;
        const focusPos = bodyPosition(world, focus.id, game.time);

        const star = systemStar(world, focus);
        const starPos = bodyPosition(world, star.id, game.time);
        const toStar = sub(starPos, focusPos);
        const toStarLen = Math.hypot(toStar.x, toStar.y, toStar.z) || 1;
        this.sun.position.set(
            (toStar.x / toStarLen) * 1e7,
            (toStar.y / toStarLen) * 1e7,
            (toStar.z / toStarLen) * 1e7
        );
        this.sun.target.position.set(0, 0, 0);

        if (this.needsCameraReset) {
            const dir = { x: 0.6, y: 0.8, z: 0.4 };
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

        // Forecast trajectory and overlays in the selected display frame.
        const displayRef = this.resolveDisplayRef(game);
        const refRel = sub(bodyPosition(world, displayRef.id, game.time), focusPos);
        this.refreshCoast(game, displayRef.id, performance.now());
        if (this.shipOrbit) {
            this.setVec(this.shipOrbit, refRel);
        }

        // Maneuver forecast overlay, node marker and handles.
        const info = game.maneuverInfo();
        this.updateManeuverVisuals(info, world, game.time, focusPos, displayRef.id);
        this.panel.update(info, game.hudRef().name);

        const forecast = info?.forecast ?? null;
        if (this.maneuverApproachesRef !== forecast) {
            this.maneuverApproachesRef = forecast;
            const samples = forecast
                ? forecast.samples.filter((s) => s.t >= forecast.burnStart - 1e-6)
                : [];
            this.maneuverApproaches = findClosestApproaches(world, samples);
        }
        this.updateApproachOverlays(game, displayRef, focusPos, info);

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

    private pickCoastTime(clickX: number, clickY: number): number | null {
        if (!this.game || !this.coastForecast) return null;
        const game = this.game;
        const world = game.fullWorld;
        const focusPos = bodyPosition(world, this.focusId, game.time);
        const refRel = sub(bodyPosition(world, this.coastRefId, game.time), focusPos);
        const points: { x: number; y: number; t: number }[] = [];
        for (const s of this.coastForecast.samples) {
            const p = add(refRel, trajectorySampleRelativeTo(world, this.coastRefId, s));
            const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
            if (v.z < -1 || v.z > 1) continue;
            points.push({
                x: ((v.x + 1) / 2) * window.innerWidth,
                y: ((1 - v.y) / 2) * window.innerHeight,
                t: s.t,
            });
        }
        return pickTrajectoryTime(points, clickX, clickY);
    }

    private armClickSuppress(): void {
        // Time window (instead of a boolean reset by the first click) swallows
        // every synthesized click of a multi-pointer release and still clears
        // well before the user's next deliberate tap.
        this.suppressClickUntil = performance.now() + CLICK_SUPPRESS_WINDOW_MS;
    }

    private onClick = (e: MouseEvent): void => {
        if (!this.visible || !this.game) return;
        if (performance.now() < this.suppressClickUntil) return;
        const hit = pickBody(this.screenPoints(), e.clientX, e.clientY);
        if (hit) {
            this.game.target = hit;
            this.game.refBody = hit;
            return;
        }
        if (!this.game.maneuverExecuting) {
            const t = this.pickCoastTime(e.clientX, e.clientY);
            if (t !== null && t > this.game.time) {
                this.game.maneuver = {
                    refBodyId: this.game.hudRef().id,
                    time: t,
                    prograde: 0,
                    normal: 0,
                    radial: 0,
                };
                return;
            }
        }
        this.game.target = null;
        this.game.refBody = null;
    };

    private onDblClick = (e: MouseEvent): void => {
        if (!this.visible || !this.game) return;
        const hit = pickBody(this.screenPoints(), e.clientX, e.clientY);
        if (hit) {
            this.focusId = hit.id;
        }
    };

    private projectPoint(p: Vec3): { x: number; y: number } {
        const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
        return {
            x: ((v.x + 1) / 2) * window.innerWidth,
            y: ((1 - v.y) / 2) * window.innerHeight,
        };
    }

    private onPointerDown = (e: PointerEvent): void => {
        if (!this.visible || !this.game || e.button !== 0) return;
        this.activePointers.add(e.pointerId);
        if (this.activePointers.size >= 2) {
            // Second finger: this is a pinch/dolly gesture, never a map tap.
            this.gestureWasMulti = true;
            this.pressStart = null;
            this.armClickSuppress();
            return;
        }
        this.pressStart = {
            x: e.clientX,
            y: e.clientY,
            pointerId: e.pointerId,
            pointerType: e.pointerType,
        };
        const maneuver = this.game.maneuver;
        if (!maneuver || this.game.maneuverExecuting) return;
        const info = this.game.maneuverInfo();
        if (!info) return;
        const f = info.forecast;
        const nodePosVec = this.nodeMarker.position;
        const nodePos = { x: nodePosVec.x, y: nodePosVec.y, z: nodePosVec.z };
        const nodeDist = this.camera.position.distanceTo(
            new THREE.Vector3(nodePos.x, nodePos.y, nodePos.z)
        );
        const scale = Math.max(nodeDist, 1);
        const handleLength = scale * 0.045;
        const nodeScreen = this.projectPoint(nodePos);

        let best: { axis: ManeuverAxis; dist: number } | null = null;
        const handleHitPx = e.pointerType === 'touch' ? TOUCH_HANDLE_HIT_PX : HANDLE_HIT_PX;
        for (const def of AXIS_DEFS) {
            const dir = f.basis[def.axis];
            for (const sign of [1, -1] as const) {
                const p = {
                    x: nodePos.x + dir.x * handleLength * sign,
                    y: nodePos.y + dir.y * handleLength * sign,
                    z: nodePos.z + dir.z * handleLength * sign,
                };
                const sp = this.projectPoint(p);
                const d = Math.hypot(sp.x - e.clientX, sp.y - e.clientY);
                if (d <= handleHitPx && (!best || d < best.dist)) {
                    best = { axis: def.axis, dist: d };
                }
            }
        }
        if (!best) return;

        const dir = f.basis[best.axis];
        const tipRel = {
            x: nodePos.x + dir.x * handleLength,
            y: nodePos.y + dir.y * handleLength,
            z: nodePos.z + dir.z * handleLength,
        };
        const tipScreen = this.projectPoint(tipRel);
        const dx = tipScreen.x - nodeScreen.x;
        const dy = tipScreen.y - nodeScreen.y;
        const pxLen = Math.hypot(dx, dy);
        if (pxLen < 1e-3) return;
        const axisScreenX = dx / pxLen;
        const axisScreenY = dy / pxLen;
        const dvPerPx = 500 / Math.max(20, pxLen);

        this.drag = {
            axis: best.axis,
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startValue: maneuver[best.axis],
            axisScreenX,
            axisScreenY,
            dvPerPx,
            moved: false,
            pointerType: e.pointerType,
        };
        this.controls.enabled = false;
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();
    };

    private onPointerMove = (e: PointerEvent): void => {
        if (!this.drag || e.pointerId !== this.drag.pointerId) return;
        const dx = e.clientX - this.drag.startX;
        const dy = e.clientY - this.drag.startY;
        const moveSlop = this.drag.pointerType === 'touch' ? 8 : 2;
        if (!this.drag.moved && Math.hypot(dx, dy) <= moveSlop) return;
        this.drag.moved = true;
        const game = this.game;
        if (!game || !game.maneuver || game.maneuverExecuting) return;
        const along = dx * this.drag.axisScreenX + dy * this.drag.axisScreenY;
        game.maneuver[this.drag.axis] = Math.round(
            this.drag.startValue + along * this.drag.dvPerPx
        );
    };

    private onPointerUp = (e: PointerEvent): void => {
        this.activePointers.delete(e.pointerId);
        if (this.gestureWasMulti) {
            if (this.drag) this.endDrag();
            this.armClickSuppress();
            if (this.activePointers.size === 0) this.gestureWasMulti = false;
            this.pressStart = null;
            return;
        }
        if (this.drag && e.pointerId === this.drag.pointerId) {
            this.endDrag();
            this.pressStart = null;
            this.lastTouchTap = null;
            // A handle tap or drag also emits a click on the shared canvas; swallow it.
            this.armClickSuppress();
            return;
        }
        if (this.pressStart && e.pointerId === this.pressStart.pointerId) {
            const { x, y, pointerType } = this.pressStart;
            const moved = Math.hypot(e.clientX - x, e.clientY - y) > tapSlopForPointer(pointerType);
            this.pressStart = null;
            if (moved || e.type === 'pointercancel') {
                if (moved) this.armClickSuppress();
                return;
            }
            if (pointerType === 'touch') {
                const now = performance.now();
                if (isTouchDoubleTap(this.lastTouchTap, e.clientX, e.clientY, now)) {
                    this.lastTouchTap = null;
                    if (this.visible && this.game) {
                        const hit = pickBody(this.screenPoints(), e.clientX, e.clientY);
                        if (hit) this.focusId = hit.id;
                    }
                } else {
                    this.lastTouchTap = { x: e.clientX, y: e.clientY, t: now };
                }
            }
        }
    };

    private endDrag(): void {
        if (!this.drag) return;
        this.drag = null;
        this.controls.enabled = this.visible;
    }

    dispose(): void {
        this.coastForecastClient.dispose();
        this.controls.dispose();
        this.renderer.domElement.removeEventListener('click', this.onClick);
        this.renderer.domElement.removeEventListener('dblclick', this.onDblClick);
        this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown, {
            capture: true,
        });
        window.removeEventListener('pointermove', this.onPointerMove);
        window.removeEventListener('pointerup', this.onPointerUp);
        window.removeEventListener('pointercancel', this.onPointerUp);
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
        this.nodeMarker.geometry.dispose();
        (this.nodeMarker.material as THREE.Material).dispose();
        for (const line of this.axisLines.values()) {
            line.geometry.dispose();
            (line.material as THREE.Material).dispose();
        }
        for (const knob of this.handleKnobs) {
            knob.mesh.geometry.dispose();
            (knob.mesh.material as THREE.Material).dispose();
        }
        this.disposeLine(this.shipOrbit);
        this.disposeLine(this.maneuverPath);
        this.clearApproachVisuals();
        this.panel.dispose();
        this.approachPanel.dispose();
        this.help.remove();
        window.removeEventListener('resize', this.onResize);
    }
}
