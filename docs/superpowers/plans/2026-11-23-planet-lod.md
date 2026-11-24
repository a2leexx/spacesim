# Planet Surface (Perlin + Quadtree LOD + Map-only Orbits) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the smooth sphere + popping flat patch with a Perlin-noise cube-sphere quadtree that deepens seamlessly to metre cells near the ship, and show orbit lines only in the 2D map.

**Architecture:** One shared 3D Perlin fbm height field (`surfaceHeight`) is sampled by both the Rapier ground heightfield and the visual quadtree vertices, so physics and visuals agree by construction. The quadtree is a 2:1-balanced cube-sphere (6 faces) with distance-based LOD; each node is its own mesh whose edge indices stitch to neighbour LOD (±1). Render positions stay relative to the ship (floating origin).

**Tech Stack:** TypeScript, Three.js v0.187, Rapier (unchanged), vitest v5, Vite v8.

**Spec:** `docs/superpowers/specs/2026-11-23-planet-lod-design.md`

## Global Constraints

- Render positions relative to ship origin; planet radius ~6.371e5 m; f32 render precision.
- `surfaceHeight` is the single source of terrain height for physics AND visuals.
- Quadtree neighbours differ by ≤1 LOD level (2:1 balance); stitching handles only ±1.
- Shared edge vertices computed from identical sphere point + height → watertight.
- Per-node meshes (no single-mesh requirement). Prototype-lean; no textures/atmosphere.
- Test command: `npm test` (vitest run). Build: `npm run build` (`tsc --noEmit && vite build`).
- `noUnusedLocals` is on — no unused imports/vars.

## Review Focus

- Descending fast across many LOD levels at once → no cracks, no missing tiles (balance + stitching hold).
- Landing far from the spawn pad → ground heightfield matches the visible global terrain (not pad-local noise).
- Crossing a cube-face boundary → adjacent faces' shared edges coincide (no face seam).
- Normals at stitched edges → no lighting seam (analytic normals from the height field).
- Orbit lines → absent in flight view, present in map; no dead `OrbitLine` references remain.

---

### Task 1: Shared 3D Perlin height field

**Files:**
- Create: `src/sim/noise.ts`
- Test: `tests/sim/noise.test.ts`

**Interfaces:**
- Consumes: `Vec3`, `v3`, `len`, `scale`, `norm` from `src/sim/vec3`; `Body` from `src/sim/body`.
- Produces:
  - `perlin3(x: number, y: number, z: number, seed: number): number` (range ≈ [-1,1])
  - `fbm3(p: Vec3, octaves: number, seed: number): number`
  - `surfaceHeight(body: Body, p: Vec3): number` — `p` is a planet-centered surface point in metres; returns height above mean radius (metres).
  - `export const PAD_RADIUS = 40`

- [ ] **Step 1: Write failing tests** (`tests/sim/noise.test.ts`)

```ts
import { describe, it, expect } from 'vitest'
import { perlin3, fbm3, surfaceHeight, PAD_RADIUS } from '../../src/sim/noise'
import { v3 } from '../../src/sim/vec3'
import type { Body } from '../../src/sim/body'

const body = { id: '1a', radius: 6.371e5 } as Body

describe('perlin3', () => {
  it('is deterministic and bounded', () => {
    expect(perlin3(1.5, 2.5, 3.5, 7)).toBe(perlin3(1.5, 2.5, 3.5, 7))
    for (let i = 0; i < 50; i++) {
      const v = perlin3(i * 0.37, i * 0.11, i * 0.53, 7)
      expect(Math.abs(v)).toBeLessThanOrEqual(1)
    }
  })
  it('is continuous (nearby samples close)', () => {
    const a = perlin3(1, 1, 1, 7)
    const b = perlin3(1.001, 1, 1, 7)
    expect(Math.abs(a - b)).toBeLessThan(0.05)
  })
})

describe('surfaceHeight', () => {
  it('is flat at the spawn pad point', () => {
    expect(surfaceHeight(body, v3(0, body.radius, 0))).toBeCloseTo(0, 9)
  })
  it('stays within amplitude bounds', () => {
    for (let i = 0; i < 30; i++) {
      const p = v3(Math.cos(i) * body.radius, Math.sin(i) * body.radius, i * 1000)
      expect(Math.abs(surfaceHeight(body, p))).toBeLessThanOrEqual(300)
    }
  })
  it('is deterministic', () => {
    const p = v3(12345, body.radius, 6789)
    expect(surfaceHeight(body, p)).toBe(surfaceHeight(body, p))
  })
})
```

- [ ] **Step 2: Run to verify fail** — `npx vitest run tests/sim/noise.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/sim/noise.ts`**

Classic improved Perlin 3D: a 512-entry permutation table built deterministically from `seed` (cache tables in a `Map<number, Uint8Array>`), gradient hash via the standard 12-gradient bit trick, fade `t³(t(6t−15)+10)`, trilinear interpolation. `fbm3` sums `octaves` (lacunarity 2, gain 0.5), divided by the amplitude sum. Constants: `AMP = 300`, `FREQ = 1 / 1500`, `OCTAVES = 4`. `surfaceHeight(body, p)`:
`h = fbm3(scale(p, FREQ), OCTAVES, seedOf(body.id)) * AMP`; then pad flatten — `pad = v3(0, body.radius, 0)`, `d = len(sub(p, pad))`; if `d < PAD_RADIUS` multiply `h` by `smooth(d / PAD_RADIUS)` (`smooth(t)=t*t*(3-2*t)`). `seedOf` = string hash (same scheme as current `rapierShip.seedOf`). Export `PAD_RADIUS = 40`.

- [ ] **Step 4: Run to verify pass** — `npx vitest run tests/sim/noise.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git add src/sim/noise.ts tests/sim/noise.test.ts && git commit -m "feat(sim): shared 3D Perlin fbm height field for planet surface"`

---

### Task 2: Wire Rapier ground to the shared field

**Files:**
- Modify: `src/physics/rapierShip.ts` (remove local value-noise/fbm; `heightAt`; `buildGround` heights loop; import `PAD_RADIUS`)
- Test: `tests/physics/rapierShip.test.ts` (add consistency test; existing `heightAt` tests stay)

**Interfaces:**
- Consumes: `surfaceHeight`, `PAD_RADIUS` from `src/sim/noise`.
- Produces: `heightAt(body: Body, x: number, z: number): number` unchanged signature (now pad-relative sample of the global field).

- [ ] **Step 1: Write failing test** (add to `tests/physics/rapierShip.test.ts`)

```ts
import { surfaceHeight } from '../../src/sim/noise'
// ...
it('ground height matches the global field at the same surface point', () => {
  const x = 50, z = -30
  const local = heightAt(body, x, z)
  const p = scale(norm(v3(x, body.radius, z)), body.radius)
  expect(local).toBeCloseTo(surfaceHeight(body, p), 6)
})
```
(Import `scale`, `norm` from `../../src/sim/vec3`.)

- [ ] **Step 2: Run to verify fail** — `npx vitest run tests/physics/rapierShip.test.ts`. Expected: FAIL (old value-noise differs).

- [ ] **Step 3: Implement** — Delete `hash2`, `valueNoise`, `fbm`, `smooth`, `seedOf`, `TERRAIN_AMP` from `rapierShip.ts`; import `surfaceHeight`, `PAD_RADIUS` from `../sim/noise`. Redefine:
`heightAt(body, x, z) = surfaceHeight(body, scale(norm(v3(x, body.radius, z)), body.radius))`.
In `buildGround`, build a tangent basis at `surfaceWorld` (`radial = norm(surfaceWorld)`, pick `Tx = norm(cross(radial, ref))` with `ref` not parallel, `Tz = cross(radial, Tx)`); for each grid offset `(x, z)` sample `surfaceHeight(body, scale(norm(add(surfaceWorld, add(scale(Tx, x), scale(Tz, z)))), body.radius))`. Keep `PAD_RADIUS` re-export if other code imports it from here (else import directly from noise).

- [ ] **Step 4: Run to verify pass** — `npx vitest run tests/physics/rapierShip.test.ts`. Expected: PASS (incl. existing pad/determinism/bounds tests).

- [ ] **Step 5: Commit** — `git add src/physics/rapierShip.ts tests/physics/rapierShip.test.ts && git commit -m "feat(physics): ground heightfield samples the shared global Perlin field"`

---

### Task 3: Cube-sphere mapping + LOD selection + 2:1 balance

**Files:**
- Create: `src/render/planetQuadtree.ts` (pure logic portion)
- Test: `tests/render/planetQuadtree.test.ts`

**Interfaces:**
- Consumes: `Vec3`, `v3`, `add`, `sub`, `scale`, `norm`, `len`, `cross`, `dot` from `src/sim/vec3`.
- Produces:
  - `interface QNode { face: number; depth: number; ix: number; iz: number }`
  - `cubeToSphere(face: number, u: number, v: number): Vec3` (unit vector; u,v∈[0,1])
  - `nodeDir(n: QNode): Vec3` (center unit dir)
  - `nodeSize(n: QNode, radius: number): number` (world chord size of the node)
  - `selectNodes(shipDir: Vec3, radius: number, maxDepth: number, splitK: number): QNode[]` (balanced leaves)
  - `neighborDepths(n: QNode, leaves: QNode[]): [number, number, number, number]` (edges 0:−u,1:+u,2:−v,3:+v)

- [ ] **Step 1: Write failing tests** (`tests/render/planetQuadtree.test.ts`)

```ts
import { describe, it, expect } from 'vitest'
import { cubeToSphere, nodeDir, nodeSize, selectNodes, neighborDepths, type QNode } from '../../src/render/planetQuadtree'
import { len, sub } from '../../src/sim/vec3'

const R = 6.371e5

describe('cubeToSphere', () => {
  it('returns unit vectors for all faces', () => {
    for (let f = 0; f < 6; f++)
      for (const [u, v] of [[0, 0], [0.5, 0.5], [1, 1], [0.2, 0.8]])
        expect(len(cubeToSphere(f, u, v))).toBeCloseTo(1, 9)
  })
})

describe('selectNodes', () => {
  it('splits near the ship, stays coarse far away', () => {
    const shipDir = cubeToSphere(0, 0.5, 0.5)
    const leaves = selectNodes(shipDir, R, 18, 2.5)
    const near = leaves.filter(n => len(sub(nodeDir(n), shipDir)) * R < 2000)
    const far = leaves.filter(n => len(sub(nodeDir(n), shipDir)) * R > R)
    expect(Math.max(...near.map(n => n.depth))).toBeGreaterThan(Math.max(...far.map(n => n.depth)))
  })
  it('is 2:1 balanced (neighbour depth diff ≤ 1)', () => {
    const leaves = selectNodes(cubeToSphere(0, 0.5, 0.5), R, 18, 2.5)
    for (const n of leaves)
      for (const d of neighborDepths(n, leaves))
        expect(Math.abs(d - n.depth)).toBeLessThanOrEqual(1)
  })
  it('covers the globe with bounded node count', () => {
    const leaves = selectNodes(cubeToSphere(0, 0.5, 0.5), R, 18, 2.5)
    expect(leaves.length).toBeGreaterThan(6)
    expect(leaves.length).toBeLessThan(2000)
  })
})
```

- [ ] **Step 2: Run to verify fail** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement pure logic** — `cubeToSphere`: map (face,u,v) to cube coords in [-1,1] (face 0:+X,1:−X,2:+Y,3:−Y,4:+Z,5:−Z), then `norm`. `nodeDir`: `cubeToSphere(face, (ix+0.5)/2^d, (iz+0.5)/2^d)`. `nodeSize`: chord ≈ `len(cubeToSphere(face,(ix+1)/s,iz/s) - cubeToSphere(face,ix/s,iz/s)) * radius` (s=2^d). `selectNodes`: recursive split from 6 roots when `len(sub(shipDir, nodeDir(n)))*radius < splitK*nodeSize(n,radius)` and `depth<maxDepth`; then enforce 2:1 balance by repeatedly splitting any leaf with a neighbour >1 level coarser until stable. `neighborDepths`: for each edge compute the adjacent UV region centre (wrapping across faces via cube adjacency), find the leaf containing it, return its depth. Keep a `Map` keyed by `face/depth/ix/iz` for lookup.

- [ ] **Step 4: Run to verify pass** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git add src/render/planetQuadtree.ts tests/render/planetQuadtree.test.ts && git commit -m "feat(render): cube-sphere quadtree LOD selection with 2:1 balance"`

---

### Task 4: Stitched node geometry (watertight edges)

**Files:**
- Modify: `src/render/planetQuadtree.ts` (add geometry)
- Test: `tests/render/planetQuadtree.test.ts` (add)

**Interfaces:**
- Consumes: `surfaceHeight` from `src/sim/noise`; `Body`; THREE; Task 3 functions.
- Produces:
  - `const GRID = 16` (quads per node edge)
  - `edgePoint(body: Body, n: QNode, edge: number, t: number, radius: number): Vec3` — planet-centered surface point along an edge at parameter t∈[0,1] (shared by both adjacent nodes).
  - `buildNodeGeometry(body: Body, n: QNode, nd: [number,number,number,number], radius: number): THREE.BufferGeometry`

- [ ] **Step 1: Write failing test** (add)

```ts
import { edgePoint, buildNodeGeometry } from '../../src/render/planetQuadtree'
// body fixture with id/radius as in noise.test
it('shared edge points coincide across a coarse/fine boundary (watertight)', () => {
  const leaves = selectNodes(cubeToSphere(0, 0.5, 0.5), R, 18, 2.5)
  // find a fine node with a coarser neighbour
  for (const n of leaves) {
    const nd = neighborDepths(n, leaves)
    for (let e = 0; e < 4; e++) {
      if (nd[e] === n.depth - 1) {
        const coarse = leaves.find(m => m.face === n.face && m.depth === nd[e] &&
          /* adjacent across edge e */ true)!
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const pf = edgePoint(body, n, e, t, R)
          const pc = edgePoint(body, coarse, (e ^ 1), 1 - t, R) // opposite edge, reversed
          // both must lie on the same sphere point + height
          expect(len(sub(pf, pc))).toBeLessThan(1e-6)
        }
        return
      }
    }
  }
})
it('buildNodeGeometry produces positions, normals and indices', () => {
  const n: QNode = { face: 0, depth: 2, ix: 1, iz: 1 }
  const g = buildNodeGeometry(body, n, [2, 2, 2, 2], R)
  expect(g.attributes.position.count).toBeGreaterThan(0)
  expect(g.attributes.normal.count).toBe(g.attributes.position.count)
  expect(g.index!.count).toBeGreaterThan(0)
})
```
(The implementer resolves the exact coarse-neighbour lookup and edge-opposite mapping; the invariant is `len(pf − pc) < 1e-6` for shared points. If the coarse/fine pair search is awkward, assert the invariant directly via `edgePoint` on two nodes known to share an edge from `selectNodes`.)

- [ ] **Step 2: Run to verify fail** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: FAIL (edgePoint/buildNodeGeometry undefined).

- [ ] **Step 3: Implement** — `edgePoint`: compute the edge's UV endpoints from `n`, interpolate `t`, `cubeToSphere` → `dir`, surface point `scale(dir, radius + surfaceHeight(body, scale(dir, radius)))`. Because both neighbours derive the same UV point, positions coincide exactly. `buildNodeGeometry`: build a (GRID+1)² vertex grid over the node UV region; positions via `edgePoint`-style sampling; **analytic normals** from the height-field gradient (finite differences of `surfaceHeight` in two tangent directions, cross product) so normals match across nodes. Indices: interior quads normal; for each edge use `nd[e]` — if neighbour coarser (`depth−1`) emit a fan collapsing odd border vertices to the coarse edge; if finer (`depth+1`) insert midpoints matching the fine edge; if equal, normal strip. Cache nothing here (pure).

- [ ] **Step 4: Run to verify pass** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git add src/render/planetQuadtree.ts tests/render/planetQuadtree.test.ts && git commit -m "feat(render): stitched per-node geometry with watertight shared edges"`

---

### Task 5: Quadtree manager, PlanetView integration, map-only orbits

**Files:**
- Modify: `src/render/planetQuadtree.ts` (add `PlanetQuadtree` class)
- Modify: `src/render/planetView.ts` (façade owns quadtree; remove sphere/patch)
- Modify: `src/render/scene.ts` (remove `OrbitLine` import/field/usage)
- Delete: `src/render/orbitLine.ts`
- Test: `tests/render/planetQuadtree.test.ts` (add manager test)

**Interfaces:**
- Consumes: Tasks 3–4; `Game`; `bodyPosition`; THREE.
- Produces: `class PlanetQuadtree { constructor(scene: THREE.Scene); update(game: Game, planetPos: Vec3, origin: Vec3): void }`. `PlanetView.update(game, planetPos, origin)` signature unchanged.

- [ ] **Step 1: Write failing test** (add)

```ts
import { PlanetQuadtree } from '../../src/render/planetQuadtree'
import * as THREE from 'three'
// minimal game stub: { central: body, ship: { r: planetPos + dir*(R+alt) }, fullWorld, time }
it('PlanetQuadtree.update yields bounded meshes positioned near the origin', () => {
  const scene = new THREE.Scene()
  const qt = new PlanetQuadtree(scene)
  const planetPos = v3(0, 0, 0)
  const dir = cubeToSphere(0, 0.5, 0.5)
  const game = { central: body, ship: { r: scale(dir, R + 1000) }, fullWorld: { byId: new Map() }, time: 0 } as any
  qt.update(game, planetPos, scale(dir, R + 1000))
  const meshes = scene.children.filter(c => (c as THREE.Mesh).isMesh) as THREE.Mesh[]
  expect(meshes.length).toBeGreaterThan(6)
  expect(meshes.length).toBeLessThan(2000)
})
```

- [ ] **Step 2: Run to verify fail** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: FAIL (PlanetQuadtree undefined).

- [ ] **Step 3: Implement `PlanetQuadtree`** — fields: `scene`, `cache: Map<string, THREE.Mesh>`, `active: Set<string>`. `update`: `shipDir = norm(sub(game.ship.r, planetPos))`; `leaves = selectNodes(shipDir, radius, 18, 2.5)`; for each leaf compute `nd = neighborDepths`, key = `face/depth/ix/iz/nd.join`; reuse cached mesh or `buildNodeGeometry` + shared `MeshStandardMaterial({color:0x6b8f3a,roughness:1})`; position mesh at `sub(planetPos, origin)` (geometry is planet-centered); add new meshes, remove meshes no longer active (dispose geometry). Bound cache size (evict inactive).

- [ ] **Step 4: Run to verify pass** — `npx vitest run tests/render/planetQuadtree.test.ts`. Expected: PASS.

- [ ] **Step 5: Rewrite `PlanetView`** — replace sphere/terrain fields with a `PlanetQuadtree`; `update` delegates to `quadtree.update(game, planetPos, origin)`. Remove `heightAt`/THREE sphere imports no longer used.

- [ ] **Step 6: Remove orbits from flight** — in `scene.ts` delete the `OrbitLine` import, the `orbitLine` field, and its creation/update in `render`. Delete `src/render/orbitLine.ts`. Confirm `src/ui/map.ts` still draws orbits (unchanged).

- [ ] **Step 7: Full verification** — `npm test` (all green) and `npm run build` (green, no unused-import errors). Expected: PASS.

- [ ] **Step 8: Visual check** (inherently visual) — run dev, descend from orbit: continuous detail to metres, no cracks/popping; orbits absent in flight, present in map (M).

- [ ] **Step 9: Commit** — `git add -A src/render tests/render && git commit -m "feat(render): quadtree planet LOD in flight; orbit lines only in map"`

---

## Self-review notes

- Spec coverage: Perlin (T1), physics/visual consistency (T2), cube-sphere+LOD+balance (T3), stitching watertight (T4), integration + map-only orbits (T5). All spec sections mapped.
- Review Focus tests: balance (T3), far-from-pad ground (T2 consistency + global sampling), face seam (T3 cubeToSphere all faces + T4 shared edges), analytic normals (T4), orbit removal (T5 build + visual).
- Type consistency: `QNode`, `selectNodes`, `neighborDepths`, `edgePoint`, `buildNodeGeometry`, `PlanetQuadtree.update` names reused verbatim across tasks.