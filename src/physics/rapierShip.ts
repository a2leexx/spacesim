import RAPIER from '@dimforge/rapier3d-compat'
import { v3, add, sub, scale, type Vec3 } from '../sim/vec3'
import { quatRotate, type Quat, type ShipState } from '../sim/ship'
import type { Body } from '../sim/body'

const TERRAIN_AMP = 300 // metres
const PAD_RADIUS = 40 // flat spawn pad radius
export const SHIP_HALF_HEIGHT = 3
const RECENTER_DIST = 10000
const RESET_SPEED = 300 // KSP-style: transfer local speed into the frame above this

function hash2(ix: number, iz: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1013904223)) | 0
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  n = n ^ (n >>> 16)
  return (n >>> 0) / 4294967296
}

function seedOf(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0
  return h
}

const smooth = (t: number) => t * t * (3 - 2 * t)

function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = smooth(x - ix)
  const fz = smooth(z - iz)
  const a = hash2(ix, iz, seed)
  const b = hash2(ix + 1, iz, seed)
  const c = hash2(ix, iz + 1, seed)
  const d = hash2(ix + 1, iz + 1, seed)
  const top = a + (b - a) * fx
  const bot = c + (d - c) * fx
  return (top + (bot - top) * fz) * 2 - 1 // [-1, 1]
}

function fbm(x: number, z: number, seed: number): number {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let o = 0; o < 3; o++) {
    sum += amp * valueNoise(x * freq, z * freq, seed + o * 101)
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}

// Terrain height above mean surface (metres) at local surface coords (x, z).
export function heightAt(body: Body, x: number, z: number): number {
  const seed = seedOf(body.id)
  let h = fbm(x * 0.002, z * 0.002, seed) * TERRAIN_AMP
  const d = Math.hypot(x, z)
  if (d < PAD_RADIUS) h *= smooth(d / PAD_RADIUS)
  return h
}

export class RapierShip {
  private world: RAPIER.World
  private body: RAPIER.RigidBody
  private origin: Vec3 = v3(0, 0, 0)
  private frameVel: Vec3 = v3(0, 0, 0)
  private params: ShipState
  private groundCollider: RAPIER.Collider | null = null
  private groundLocal: Vec3 = v3(0, 0, 0)
  readonly mass: number

  constructor(mass = 1000) {
    this.mass = mass
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 })
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0, 0)
      .setGravityScale(0)
      .setCcdEnabled(true)
    this.body = this.world.createRigidBody(desc)
    const volume = 2 * 1 * (2 * SHIP_HALF_HEIGHT) * (2 * 1)
    const col = RAPIER.ColliderDesc.cuboid(1, SHIP_HALF_HEIGHT, 1)
      .setDensity(mass / volume)
      .setFriction(0.8)
      .setRestitution(0)
    this.world.createCollider(col, this.body)
    this.params = {
      r: v3(0, 0, 0),
      v: v3(0, 0, 0),
      attitude: { w: 1, x: 0, y: 0, z: 0 },
      omega: v3(0, 0, 0),
      throttle: 0,
      thrustAccel: 30,
      mass,
      dragCoef: 0.01,
    }
  }

  seed(state: ShipState): void {
    this.origin = state.r
    this.frameVel = state.v // frame carries the inertial velocity; local velocity starts at 0
    this.params = { ...state }
    this.body.setTranslation({ x: 0, y: 0, z: 0 }, true)
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.body.setRotation(
      { x: state.attitude.x, y: state.attitude.y, z: state.attitude.z, w: state.attitude.w },
      true,
    )
    this.body.setAngvel({ x: state.omega.x, y: state.omega.y, z: state.omega.z }, true)
    if (this.groundCollider) {
      // groundLocal stays relative to origin; origin reset to ship pos shifts it
      this.groundCollider.setTranslation({
        x: this.groundLocal.x,
        y: this.groundLocal.y,
        z: this.groundLocal.z,
      })
    }
  }

  buildGround(body: Body, surfaceWorld: Vec3): void {
    if (this.groundCollider) {
      this.world.removeCollider(this.groundCollider, true)
      this.groundCollider = null
    }
    this.groundLocal = sub(surfaceWorld, this.origin)
    const n = 32
    const span = 200
    const heights = new Float32Array((n + 1) * (n + 1))
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = (i / n - 0.5) * span
        const z = (j / n - 0.5) * span
        heights[j * (n + 1) + i] = heightAt(body, x, z)
      }
    }
    const desc = RAPIER.ColliderDesc.heightfield(n, n, heights, { x: span, y: 1, z: span })
      .setTranslation(this.groundLocal.x, this.groundLocal.y, this.groundLocal.z)
      .setFriction(0.8)
      .setRestitution(0)
    this.groundCollider = this.world.createCollider(desc)
  }

  step(dt: number, accelWorld: Vec3, thrustAccel: number, attitude: Quat): void {
    this.world.timestep = dt
    this.body.resetForces(true)
    const thrustDir = quatRotate(attitude, v3(0, 0, 1))
    const force = scale(add(accelWorld, scale(thrustDir, thrustAccel)), this.mass)
    this.body.addForce({ x: force.x, y: force.y, z: force.z }, true)
    this.body.setRotation({ x: attitude.x, y: attitude.y, z: attitude.z, w: attitude.w }, true)
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    this.world.step()
    // The frame moves with the accumulated velocity: Rapier only integrates the
    // small local linvel, so origin must carry frameVel*dt or position lags speed.
    const frameShift = scale(this.frameVel, dt)
    this.origin = add(this.origin, frameShift)
    if (this.groundCollider) {
      // ground is fixed in the planet frame, so it shifts opposite the origin
      this.groundLocal = sub(this.groundLocal, frameShift)
      this.groundCollider.setTranslation({
        x: this.groundLocal.x,
        y: this.groundLocal.y,
        z: this.groundLocal.z,
      })
    }
    this.recenter()
    this.resetVelocityFrame()
  }

  // KSP-style velocity floating origin: keep the Rapier-local speed small so the
  // engine's velocity cap never bites; the accumulated speed lives in frameVel.
  private resetVelocityFrame(): void {
    const lv = this.body.linvel()
    if (Math.hypot(lv.x, lv.y, lv.z) <= RESET_SPEED) return
    this.frameVel = add(this.frameVel, v3(lv.x, lv.y, lv.z))
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  }

  private recenter(): void {
    const t = this.body.translation()
    if (Math.hypot(t.x, t.y, t.z) < RECENTER_DIST) return
    const shift = v3(t.x, t.y, t.z)
    this.origin = add(this.origin, shift)
    this.body.setTranslation({ x: 0, y: 0, z: 0 }, true)
    if (this.groundCollider) {
      this.groundLocal = sub(this.groundLocal, shift)
      this.groundCollider.setTranslation({
        x: this.groundLocal.x,
        y: this.groundLocal.y,
        z: this.groundLocal.z,
      })
    }
  }

  state(): ShipState {
    const t = this.body.translation()
    const lv = this.body.linvel()
    const rot = this.body.rotation()
    const av = this.body.angvel()
    return {
      ...this.params,
      r: add(this.origin, v3(t.x, t.y, t.z)),
      v: add(this.frameVel, v3(lv.x, lv.y, lv.z)),
      attitude: { w: rot.w, x: rot.x, y: rot.y, z: rot.z },
      omega: v3(av.x, av.y, av.z),
    }
  }
}