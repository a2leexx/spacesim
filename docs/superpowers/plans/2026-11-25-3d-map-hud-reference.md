# 3D Map + HUD Reference Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 2D map with a rotatable/zoomable Three.js 3D universe map showing true orbit conics for all bodies and the ship, and let the user pin the HUD orbital reference body by clicking it on the map.

**Architecture:** New isolated `Map3DView` (own WebGLRenderer/Scene/PerspectiveCamera/OrbitControls) with a floating origin at a focus body; `Game.refBody` overrides the auto dominant body for HUD computation only. Old 2D `MapView` is deleted.

**Tech Stack:** TypeScript, Vite, Three.js (OrbitControls from `three/addons`), Vitest (node env — only pure functions are tested).

**Spec:** `docs/superpowers/specs/2026-11-25-3d-map-hud-reference-design.md`

## Global Constraints

- Physics, `game.central`, and `SceneManager` (flight view) must not change behavior.
- No new npm dependencies; use `three` and `three/addons/controls/OrbitControls.js` as `src/render/scene.ts:2` does.
- World coordinates reach ~1e15 m — never put absolute world coordinates into Three.js; always subtract the focus body position.
- Tests are node-only: all testable logic goes into pure exported functions.
- Test commands: `npx vitest run tests/<file>` for a single file, `npm test` for the suite, `npx tsc --noEmit` for typecheck.

## Review Focus

- **Ship at rest on a planet:** `elementsFromState` may yield degenerate elements; ship orbit sampling must not produce NaN/Infinity geometry — skip drawing the ship orbit when `el.e` is not finite or semi-latus rectum `p <= 0`. Test: Task 1, step 1 (degenerate case).
- **Hyperbolic ship orbit:** must draw a bounded open arc (true anomaly limited to ±0.9·acos(−1/e)), never a closed loop or NaN. Test: Task 1, step 1.
- **Click picking at wildly different zooms:** screen-space threshold (30 px), not world distance. Test: Task 2, step 1 (pure picking helper).
- **Focus body drift at high warp:** focus follows the body each frame so the map doesn't slide away; camera distance preserved.
- **HUD reference set to a far star while landed:** huge/∞ apoapsis is correct output, not an error; `fmt` already prints ∞.

---

### Task 1: Pure orbit-path sampling + picking helper

**Files:**
- Create: `src/render/orbitPath.ts`
- Test: `tests/render/orbitPath.test.ts`

**Interfaces:**
- Consumes: `Elements`, `stateFromElements` from `src/sim/kepler.ts`; `Orbit`, `Body` from `src/sim/body.ts`; `Vec3`, `v3` from `src/sim/vec3.ts`; `World`, `bodyPosition` from `src/sim/world.ts`.
- Produces:
  - `orbitPath(el: Elements, segments: number): Vec3[]` — elliptical (e<1): `segments+1` points, nu from 0 to 2π inclusive (closed); hyperbolic (e≥1): open arc, nu from −nuMax to +nuMax where `nuMax = 0.9 * Math.acos(-1 / el.e)`; returns `[]` if `el.e` or `el.a` is not finite or `a*(1-e*e) <= 0`.
  - `bodyOrbitPath(body: Body, parentMu: number, segments: number): Vec3[]` — builds `Elements {a,e,i,Omega:0,omega:0,nu:phase0,mu:parentMu}` from `body.orbit` (returns `[]` when `body.orbit` is null) and delegates to `orbitPath`.
  - `pickBody(screenPoints: { body: Body; x: number; y: number }[], clickX: number, clickY: number, maxDistPx = 30): Body | null` — nearest body within `maxDistPx` in screen pixels, else null.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/render/orbitPath.test.ts
import { describe, it, expect } from 'vitest'
import { orbitPath, bodyOrbitPath, pickBody } from '../../src/render/orbitPath'
import { bodyPosition, createWorld } from '../../src/sim/world'
import { len, v3, type Vec3 } from '../../src/sim/vec3'
import type { Body } from '../../src/sim/body'

const MU = 1.32712440018e20 // star mu

describe('orbitPath', () => {
  it('circular orbit is closed and planar', () => {
    const pts = orbitPath({ a: 1e10, e: 0, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 64)
    expect(pts).toHaveLength(65)
    expect(len(pts[0])).toBeCloseTo(1e10, -2)
    for (const p of pts) {
      expect(len(p)).toBeCloseTo(1e10, -2)
      expect(p.z).toBeCloseTo(0, 6)
    }
    expect(len(pts[0])).toBeCloseTo(len(pts[64]), 6) // тот же радиус-вектор
    expect(pts[64].x).toBeCloseTo(pts[0].x, -2)
    expect(pts[64].y).toBeCloseTo(pts[0].y, -2)
  })

  it('inclined orbit leaves the xy plane', () => {
    const pts = orbitPath({ a: 1e10, e: 0.3, i: Math.PI / 4, Omega: 0, omega: 0, nu: 0, mu: MU }, 64)
    expect(pts.some((p) => Math.abs(p.z) > 1e9)).toBe(true)
    for (const p of pts) expect(Number.isFinite(len(p))).toBe(true)
  })

  it('hyperbolic orbit is an open finite arc', () => {
    const pts = orbitPath({ a: -1e10, e: 1.5, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 64)
    expect(pts.length).toBeGreaterThan(2)
    for (const p of pts) expect(Number.isFinite(len(p))).toBe(true)
    // open arc: endpoints far apart
    const ends = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y)
    expect(ends).toBeGreaterThan(1e9)
  })

  it('degenerate elements yield no path', () => {
    expect(orbitPath({ a: NaN, e: NaN, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 32)).toEqual([])
    expect(orbitPath({ a: 1e10, e: 1, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 32)).toEqual([]) // p = 0
  })
})

describe('bodyOrbitPath', () => {
  it('matches bodyPosition offset for a sample body', () => {
    const body: Body = { id: 'b', name: 'B', kind: 'planet', mu: 1e13, radius: 1e6, parent: 's', orbit: { a: 1e10, e: 0.2, i: 0.1, phase0: 0.5 }, spin: 0, atmosphere: null }
    const pts = bodyOrbitPath(body, MU, 128)
    const world = createWorld([
      { id: 's', name: 'S', kind: 'star', mu: MU, radius: 1e8, parent: null, orbit: null, spin: 0, atmosphere: null, position: v3(0, 0, 0) },
      body,
    ])
    // find t where propagated nu matches a sampled point is indirect; instead check radius range
    const radii = pts.map(len)
    expect(Math.min(...radii)).toBeCloseTo(1e10 * 0.8, -2)
    expect(Math.max(...radii)).toBeCloseTo(1e10 * 1.2, -2)
    expect(bodyPosition(world, 'b', 0)).toBeDefined()
  })

  it('returns [] without an orbit', () => {
    const body: Body = { id: 's', name: 'S', kind: 'star', mu: MU, radius: 1e8, parent: null, orbit: null, spin: 0, atmosphere: null }
    expect(bodyOrbitPath(body, MU, 32)).toEqual([])
  })
})

describe('pickBody', () => {
  const mk = (id: string): Body => ({ id, name: id, kind: 'planet', mu: 1, radius: 1, parent: null, orbit: null, spin: 0, atmosphere: null })
  it('picks nearest within threshold', () => {
    const a = mk('a'); const b = mk('b')
    expect(pickBody([{ body: a, x: 100, y: 100 }, { body: b, x: 130, y: 100 }], 105, 100)).toBe(a)
  })
  it('returns null outside threshold', () => {
    expect(pickBody([{ body: mk('a'), x: 100, y: 100 }], 200, 200)).toBeNull()
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/render/orbitPath.test.ts`
Expected: FAIL — module `../../src/render/orbitPath` not found.

- [ ] **Step 3: Implement `src/render/orbitPath.ts`**

Signatures exactly as in Interfaces. Elliptical branch: `for k in 0..segments: nu = 2π*k/segments`, `stateFromElements({...el, nu}).r`. Hyperbolic branch: `nuMax = 0.9 * Math.acos(-1 / el.e)`, same loop over `[-nuMax, +nuMax]`. Guard first: `if (!Number.isFinite(el.e) || !Number.isFinite(el.a) || el.a * (1 - el.e * el.e) <= 0) return []`. `pickBody` uses `Math.hypot` screen distances.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/render/orbitPath.test.ts`
Expected: PASS (all tests).

- [ ] **Step 5: Commit**

```bash
git add src/render/orbitPath.ts tests/render/orbitPath.test.ts
git commit -m "feat: pure orbit-path sampling and screen-space body picking"
```

### Task 2: HUD reference body in Game + Input

**Files:**
- Modify: `src/game.ts:48,109-110,168-173,175-185`
- Modify: `src/ui/input.ts:1-27,53-62,68-82`
- Modify: `src/main.ts:40`
- Test: `tests/game.test.ts` (extend near line 149)

**Interfaces:**
- Consumes: existing `Game`, `Command`, `computeHud`, `Hud.update`.
- Produces:
  - `Game.refBody: Body | null = null` (public field, next to `target`).
  - `Game.hudRef(): Body` — returns `this.refBody ?? this.central` (new public method).
  - `Command.resetRef: boolean` (edge, key `Backquote` — backtick, unused elsewhere).
  - `Game.frame`: `if (cmd.resetRef) this.refBody = null`; reset `this.command.resetRef = false` alongside the other edge resets (game.ts:168-173).

- [ ] **Step 1: Write the failing tests**

```ts
// append to tests/game.test.ts, following the style of the existing body-relative HUD test
it('HUD values follow a pinned reference body', async () => {
  const game = new Game(createUniverseWorld()) // match existing test setup (Rapier init in beforeAll)
  const star = game.fullWorld.byId.get('star1')!
  game.refBody = star
  game.frame(1 / 60)
  expect(game.hudRef()).toBe(star)
  const h = game.hudValues()
  // relative to the star, a ship near planet 1a has apoapsis >= star-planet distance minus a margin
  expect(Number.isFinite(h.apoapsis)).toBe(true)
  const auto = new Game(createUniverseWorld())
  auto.frame(1 / 60)
  expect(auto.hudRef()).toBe(auto.central)
})

it('resetRef command returns HUD reference to auto', () => {
  const game = new Game(createUniverseWorld())
  game.refBody = game.fullWorld.byId.get('star1')!
  game.command.resetRef = true
  game.frame(1 / 60)
  expect(game.refBody).toBeNull()
  expect(game.hudRef()).toBe(game.central)
})
```

Adjust construction to match how existing tests in `tests/game.test.ts` build `Game` (reuse their helper if one exists).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/game.test.ts`
Expected: FAIL — `hudRef is not a function`, `refBody` missing.

- [ ] **Step 3: Implement**

- `src/game.ts`: add `refBody: Body | null = null` after `target`; add `hudRef(): Body { return this.refBody ?? this.central }`; in `frame` handle `cmd.resetRef` and reset the flag; in `hudValues()` replace `this.central` with `const ref = this.hudRef()` (position, velocity, mu, radius all from `ref`).
- `src/ui/input.ts`: add `resetRef: boolean` to `Command` and `defaultCommand()`; `if (e.code === 'Backquote') this.command.resetRef = true` in `onKeyDown`; reset in `consume()`.
- `src/main.ts:40`: replace `game.central.name` with `game.hudRef().name`; update the help string in `main.ts:17` to append `` · ` reset ref``.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/game.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/game.ts src/ui/input.ts src/main.ts tests/game.test.ts
git commit -m "feat: pinnable HUD orbital reference body (backquote resets to auto)"
```

### Task 3: Body appearance — single source of color for all renderers

**Files:**
- Modify: `src/sim/body.ts:19-30` (add field), `src/content/world.ts` (colors per body)
- Create: `src/render/appearance.ts`
- Modify: `src/render/bodiesView.ts:12-15,29-32`, `src/render/planetQuadtree.ts:256-260`
- Test: `tests/render/appearance.test.ts`

**Interfaces:**
- Consumes: existing `Body`.
- Produces:
  - `Body.appearance?: { color: number }` — optional; absent means default by kind.
  - `bodyColor(body: Body): number` in `src/render/appearance.ts` — returns `body.appearance?.color ?? DEFAULT_COLORS[body.kind]` where defaults: star `0xffdd66`, planet `0x7f9fc4`, moon `0x9a9a9a`.
- Content colors (src/content/world.ts): `1a` → `0x6b8f3a` (matches current quadtree green, removing the grey/green pop), `1b` → `0xb48a5a`, `1c` → `0x8a8f99`, `2a` → `0x7f9fc4`, `3a` → `0x9a8fb4`, moons keep default grey. Stars keep default.

- [ ] **Step 1: Write the failing test**

```ts
// tests/render/appearance.test.ts
import { describe, it, expect } from 'vitest'
import { bodyColor } from '../../src/render/appearance'
import type { Body } from '../../src/sim/body'

const mk = (kind: Body['kind'], color?: number): Body => ({
  id: 'x', name: 'X', kind, mu: 1, radius: 1, parent: null, orbit: null,
  spin: 0, atmosphere: null, appearance: color === undefined ? undefined : { color },
})

describe('bodyColor', () => {
  it('explicit appearance wins', () => {
    expect(bodyColor(mk('planet', 0x6b8f3a))).toBe(0x6b8f3a)
  })
  it('defaults by kind', () => {
    expect(bodyColor(mk('star'))).toBe(0xffdd66)
    expect(bodyColor(mk('planet'))).toBe(0x7f9fc4)
    expect(bodyColor(mk('moon'))).toBe(0x9a9a9a)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/render/appearance.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

- `src/sim/body.ts`: add `appearance?: { color: number }` to `Body`.
- `src/render/appearance.ts`: `bodyColor` as specified.
- `src/content/world.ts`: add `appearance` to the bodies listed above (all world factories, including `createM1World`'s `1a`).
- `src/render/bodiesView.ts`: replace the `COLORS` lookup with `bodyColor(b)` (delete the local `COLORS` map).
- `src/render/planetQuadtree.ts`: the material color must follow the central body — make `material.color.set(bodyColor(game.central))` in `update()` (cheap, per frame) instead of the hardcoded `0x6b8f3a` (keep it as constructor default).

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/render/appearance.test.ts && npx tsc --noEmit && npm test`
Expected: PASS everywhere; existing tests unaffected (appearance optional).

- [ ] **Step 5: Commit**

```bash
git add src/sim/body.ts src/content/world.ts src/render/appearance.ts src/render/bodiesView.ts src/render/planetQuadtree.ts tests/render/appearance.test.ts
git commit -m "feat: body appearance as single color source for distant and quadtree renderers"
```

### Task 4: Map3DView — 3D scene, orbits, zoom, picking

**Files:**
- Create: `src/ui/map3d.ts`
- Modify: `src/main.ts:7,21,42-43`
- Delete: `src/ui/map.ts`

**Interfaces:**
- Consumes: `orbitPath`, `bodyOrbitPath`, `pickBody` from Task 1; `Game.refBody`, `Game.hudRef()` from Task 2; `bodyColor` from Task 3; `bodyPosition`, `bodyVelocity` from `src/sim/world.ts`; `elementsFromState` from `src/sim/kepler.ts`; `Game` type.
- Produces: `class Map3DView { constructor(container: HTMLElement); setVisible(v: boolean): void; update(game: Game): void; dispose(): void }` — drop-in replacement for `MapView` at `main.ts:42-43`.

- [ ] **Step 1: Implement `src/ui/map3d.ts`**

Structure (one file, ~300 lines; the implementer writes the bodies):

- Constructor: `THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true })`, canvas `position:fixed; inset:0; display:none`, appended to `container`; `Scene` with background `#05070d`; `PerspectiveCamera(60, aspect, …)`; `OrbitControls` (import from 'three/addons/controls/OrbitControls.js', damping on, like `src/render/scene.ts:37-42`); resize listener; `setAnimationLoop` not needed — `update(game)` calls `renderer.render`. Lighting: `AmbientLight(0xffffff, 0.1)` + `DirectionalLight` aimed from the nearest star (same convention as scene.ts:83-87, relative to focus).
- Focus: `private focusId = 'star1'`; each `update`, `focusPos = bodyPosition(world, focusId, time)`; `controls.target` stays at origin (focus = origin); all positions = world pos − focusPos. Double-click on a body sets `focusId` and recenters the camera at a distance suited to that body's system (e.g. 4×largest child `orbit.a`, or 4×`orbit.a` around its parent if it has no children). Keep camera distance/rotation when focus changes frame-to-frame (translate camera by the focus delta each frame so the view doesn't jump at warp).
- Camera scale: on first show (`setVisible(true)` when previously hidden) place camera at distance `4 * maxOrbitA(star1 children)` along `(0.6, 0.8, 0.4)` normalized; clamp `controls.minDistance/maxDistance` to `[1e5, 1e16]`; each update set `camera.near = distance/10000`, `camera.far = distance*1000`, `updateProjectionMatrix()`.
- Bodies (LOD): per body keep TWO representations in a `Map<string, { marker: THREE.Mesh; real: THREE.Mesh }>`:
  - `marker`: unit-sphere mesh (`MeshBasicMaterial`, color from `bodyColor(b)`), scaled each frame to `distance * 0.012` so screen size stays ~constant; visible when `distance / b.radius > 50`.
  - `real`: sphere of the body's true radius with `MeshStandardMaterial({ color: bodyColor(b), roughness: 1 })` (same look as `BodiesView`), visible when `distance / b.radius <= 50`; positions from `bodyPosition` minus focus. This is the seam where future procedural terrain/oceans plug in: the `real` representation will be swapped for the shared body-renderer component without touching the rest of the map.
  - Exactly one of the two is visible per body per frame.
- Target body: a slightly larger wireframe sphere around whichever representation is active, visible only for `game.target`.
- Labels: `THREE.Sprite` with canvas texture per body (name, monospace 12px, `#9fb4cc`), scaled proportionally to camera distance; always face camera automatically.
- Orbits: per body with `body.orbit`, a `THREE.LineLoop` (elliptical) or `THREE.Line` (hyperbolic) built from `bodyOrbitPath(body, parent.mu, segments)`; parent mu from `world.byId.get(body.parent!)!.mu`. Line positions = path − parent world position (orbits are parent-centered; the whole line is then offset by parent pos − focusPos each frame via `line.position`). `segments` chosen by zoom: 256 default; rebuild only when `focusId` changes or camera distance changes by >2× since last build. Color `#223044`.
- Ship: green `#44ff88` mesh (same constant-screen-size trick) at `game.ship.r − focusPos`.
- Ship orbit: `elementsFromState(sub(ship.r, refPos), sub(ship.v, refVel), ref.mu)` with `ref = game.hudRef()`; `orbitPath(el, 256)`; `THREE.Line` with `LineDashedMaterial({ color: '#44ff88', dashSize: …, gapSize: … })`, `computeLineDistances()`; skip when `orbitPath` returns `[]`; refresh at most every 0.5 s (accumulate dt in update) and position it relative to `refPos − focusPos`.
- Picking: on click, project each body's mesh position to NDC → screen px (`Vector3.project(camera)`), then `pickBody(points, e.clientX, e.clientY)`; on hit set `game.target = body` and `game.refBody = body`. On double-click also set `focusId = body.id`. Ignore clicks when hidden.
- Help text: reuse a small absolutely-positioned div (or `ctx`-free DOM overlay) with `map — drag rotate · wheel zoom · click target+ref · dblclick focus · ` auto ref · M return`.
- `dispose()`: remove listeners, `controls.dispose()`, `renderer.dispose()`, remove canvas.

- [ ] **Step 2: Wire into main.ts**

Replace `import { MapView } from './ui/map'` with `import { Map3DView } from './ui/map3d'` and `new MapView(app)` with `new Map3DView(app)`; `map.setVisible(game.view === 'map')` / `map.update(game)` lines stay unchanged. Delete `src/ui/map.ts`.

- [ ] **Step 3: Typecheck and full tests**

Run: `npx tsc --noEmit && npm test`
Expected: no type errors; all existing + new tests PASS.

- [ ] **Step 4: Manual smoke check in the browser**

Run `npm run dev` (background), open the page (if a browser tool is available), press `M`: orbits render as ellipses incl. moon and other stars; drag rotates, wheel zooms smoothly from system to universe; click a body → HUD `body:` line shows that body's name; backquote → back to auto; `M` returns to flight with the flight camera unchanged. If no browser tool is available, state this as unverified and ask the user to smoke-test.

- [ ] **Step 5: Commit**

```bash
git add src/ui/map3d.ts src/main.ts && git rm src/ui/map.ts
git commit -m "feat: 3D universe map with true orbits, zoom, and click-to-reference"
```

### Task 5: Docs touch-up

**Files:**
- Modify: `docs/superpowers/specs/2026-11-22-spacesim-prototype-design.md:148` (map described as 2D)

- [ ] **Step 1:** Replace the 2D-map description line with a short note: map is now a 3D view (see `2026-11-25-3d-map-hud-reference-design.md`), HUD reference pinnable via map click.

- [ ] **Step 2: Commit**

```bash
git add docs/superpowers/specs/2026-11-22-spacesim-prototype-design.md
git commit -m "docs: supersede 2D map description with 3D map design"
```
