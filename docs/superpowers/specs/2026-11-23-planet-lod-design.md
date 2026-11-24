# Planet surface: Perlin noise + quadtree LOD + map-only orbits

Date: 2026-11-23
Status: proposed (awaiting approval)
Branch: feat/spacesim-prototype

## Intent

After the first successful orbit (physics core validated end to end), the user
wants rendering polish for the planet surface:

1. **Perlin noise** for terrain instead of the current value-noise fbm.
2. **Continuous detail on approach** — a real **quadtree** planetary LOD that
   deepens down to ~metre cells near the ship, no popping flat patch.
3. **Orbit lines only in map view** — remove them from the 3D flight scene.

The user explicitly chose **quadtree** (over a lean displaced-sphere + patch) and
**stitching** (over skirts), and clarified the result does **not** have to be a
single mesh — per-node meshes are fine.

## Goals

- Planet looks like a relief sphere from orbit; detail grows continuously and
  seamlessly as the ship descends, reaching metre-scale cells near the surface.
- No cracks between LOD levels (stitching, watertight shared edges).
- Terrain under the ship (Rapier ground) matches the visible terrain exactly.
- Orbit lines appear only in the 2D map (M), never in the 3D flight view.

## Non-goals / anti-goals

- No atmosphere/scattering, textures, biomes, erosion, megatextures.
- No single unified mesh requirement; per-node meshes are acceptable.
- No change to physics regimes, timewarp, or the Rapier local heightfield size.
- Not a production clipmap engine — prototype-lean, but a *real* quadtree.
- Failure mode to avoid: visible cracks, popping, or physics/visual mismatch.

## Constraints

- Three.js v0.187, TypeScript, Vite. Render positions are relative to the ship
  (floating origin); planet radius ~6.371e5 m. f32 render precision is adequate
  (far side ~1.2e6 m → ~0.06 m; near ship metre-exact).
- `heightAt` is shared by the Rapier ground heightfield and the visual terrain;
  they must stay consistent.
- Existing camera (OrbitControls), lighting, skybox unchanged.

## Approaches considered

- **Sphere parametrization:** cube-sphere (6 faces, each a quadtree root) vs
  lat-long grid. Chosen: **cube-sphere** — no pole singularities, uniform cells.
- **LOD metric:** distance-to-node vs screen-space error. Chosen:
  **distance** (`dist(ship, nodeCenter) < k·nodeSize` → split) — simple, robust;
  screen-space error is more precise but more code, not needed for prototype.
- **Crack handling:** skirts vs stitching. Chosen: **stitching** (user directive).
  Per-node meshes; each node's edge index buffer adapts to the neighbour's LOD.
  Skirts rejected by user.
- **Noise:** 2D value-noise (current) vs 3D Perlin fbm over the sphere. Chosen:
  **3D Perlin fbm** sampled at planet-centered surface points — one field used by
  both quadtree vertices and the Rapier ground, so they agree by construction.

## Design

### 1. Shared 3D Perlin height field (`src/sim/noise.ts`)

- Classic improved Perlin 3D (permutation table, gradient hash, fade curve),
  deterministic, seeded per body.
- `fbm3(p, octaves=4)` sums octaves (lacunarity 2, gain 0.5), normalized.
- `surfaceHeight(body, p: Vec3): number` = `fbm3(p * FREQ) * AMP`, where `p` is the
  planet-centered surface point in metres. `AMP ≈ 300` (modest, as today);
  `FREQ` chosen for features ~hundreds of metres to ~km.
- Spawn-pad flattening: blend height to 0 within `PAD_RADIUS` of the pad surface
  point (preserve current behaviour).
- `heightAt(body, x, z)` (local tangent coords used by Rapier) is re-expressed to
  sample the same global field at the corresponding surface point, so the ground
  heightfield and quadtree vertices return identical heights.

### 2. Cube-sphere quadtree (`src/render/planetQuadtree.ts`)

- 6 faces; each face maps local (u,v)∈[0,1]² → cube point → normalize → sphere
  point `dir`. Surface point = `dir * (radius + surfaceHeight(body, dir*radius))`.
- Each node = square UV region at depth `d`, rendered as its **own mesh** with an
  N×N quad grid (N=16 → 17×17 vertices). Vertex positions sampled from the shared
  height field; normals computed for lighting.
- **LOD traversal (per frame):** start at 6 roots; split a node when
  `dist(shipSurfacePoint, nodeCenter) < SPLIT_K · nodeWorldSize` and
  `depth < MAX_DEPTH`. Leaves = active meshes. `MAX_DEPTH ≈ 18` (metre cells),
  `SPLIT_K ≈ 2.5`.
- **2:1 balance:** enforce neighbour depth difference ≤ 1 so stitching only ever
  handles ±1 level (split a node if any neighbour would be >1 level coarser).
- **Stitching:** for each of a node's 4 edges, look up the neighbour's depth.
  - same depth → normal grid edge;
  - neighbour coarser (d−1) → this (finer) node's border collapses odd edge
    vertices into a fan matching the coarse edge;
  - neighbour finer (d+1) → this (coarser) node's border inserts midpoints
    matching the fine edge.
  Shared edge vertices are computed from the identical sphere point + height on
  both sides → positions coincide exactly (watertight, no cracks).
- **Cache:** geometry keyed by `(face, depth, ix, iz, edgeSignature)`; rebuild a
  node's mesh only when its LOD or neighbour signature changes, not every frame.
  Meshes positioned relative to the ship via `(planetPos − origin)` offset.
- Material: single `MeshStandardMaterial` (green, roughness 1) shared across
  nodes; lighting from the existing sun/ambient.

### 3. PlanetView integration

- Replace the smooth sphere + flat popping patch with the quadtree. The quadtree
  covers the whole globe at coarse LOD and deepens near the ship, so there is no
  separate sphere/patch swap and no pop.
- Keep `PlanetView` as the façade owning the quadtree; `SceneManager.render`
  calls `planetView.update(game, planetPos, origin)` unchanged.

### 4. Map-only orbits

- Remove `OrbitLine` from the 3D flight render (`SceneManager` no longer creates
  or updates it). The 2D `MapView` already draws orbits, so map mode is unaffected.
- Delete `src/render/orbitLine.ts` and its usage (dead code).

## Verification

- Unit tests: Perlin determinism/range/continuity; `surfaceHeight` pad flattening;
  `heightAt` agrees with `surfaceHeight` at the same surface point.
- Quadtree tests: cube-sphere mapping is unit-length; LOD splits near / merges
  far; 2:1 balance holds; **shared-edge vertex positions identical across a
  coarse/fine boundary** (the watertight invariant); node count bounded.
- Build + full vitest suite green.
- Visual (inherently visual feature): descend from orbit and confirm continuous
  detail, no cracks/popping; orbits absent in flight, present in map.

## Out of scope / deferred

- Texturing, normal maps, atmosphere rendering.
- Screen-space-error LOD, GPU tessellation, async geometry workers.