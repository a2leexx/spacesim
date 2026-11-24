import { describe, it, expect, beforeAll } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { v3, scale, norm } from '../../src/sim/vec3'
import { heightAt, RapierShip, SHIP_HALF_HEIGHT } from '../../src/physics/rapierShip'
import { surfaceHeight } from '../../src/sim/noise'
import { quatRotate, quatFromAxisAngle } from '../../src/sim/ship'
import type { Body } from '../../src/sim/body'
import type { ShipState } from '../../src/sim/ship'

const body: Body = {
  id: '1a',
  name: '1a',
  kind: 'planet',
  mu: 3.986e12,
  radius: 6.371e5,
  parent: null,
  orbit: null,
  spin: 0,
  atmosphere: null,
  position: v3(0, 0, 0),
}

const IDENTITY = { w: 1, x: 0, y: 0, z: 0 }
// flight attitude as in game spawn: thrust (+Z) points up (+Y)
const UPRIGHT = quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2)

function shipState(r: ShipState['r'], v: ShipState['v']): ShipState {
  return {
    r,
    v,
    attitude: IDENTITY,
    omega: v3(0, 0, 0),
    throttle: 0,
    thrustAccel: 30,
    mass: 1000,
    dragCoef: 0.01,
  }
}

beforeAll(async () => {
  await RAPIER.init()
})

describe('heightAt', () => {
  it('is flat (0) at the spawn pad center', () => {
    expect(heightAt(body, 0, 0)).toBeCloseTo(0, 12)
  })

  it('is deterministic', () => {
    expect(heightAt(body, 123, 456)).toBe(heightAt(body, 123, 456))
    expect(heightAt(body, -900, 250)).toBe(heightAt(body, -900, 250))
  })

  it('stays within amplitude bounds', () => {
    for (const [x, z] of [[1000, 1000], [5000, -3000], [-2000, 8000], [12345, 6789]]) {
      expect(Math.abs(heightAt(body, x, z))).toBeLessThanOrEqual(300)
    }
  })

  it('matches the global field at the same surface point', () => {
    const x = 50
    const z = -30
    const local = heightAt(body, x, z)
    const p = scale(norm(v3(x, body.radius, z)), body.radius)
    expect(local).toBeCloseTo(surfaceHeight(body, p), 6)
  })
})

describe('RapierShip', () => {
  it('free fall: velocity gain ≈ g·dt (no ground)', () => {
    const rs = new RapierShip(1000)
    rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)))
    rs.step(0.1, v3(0, -9.8, 0), 0, IDENTITY)
    const st = rs.state()
    expect(st.v.y).toBeCloseTo(-0.98, 1)
  })

  it('handoff: seed(r,v) → state() preserves r,v (<1% jump)', () => {
    const rs = new RapierShip(1000)
    const r = v3(1e7, 2e7, 3e7)
    const v = v3(100, 200, 300)
    rs.seed(shipState(r, v))
    const st = rs.state()
    expect(Math.abs(st.r.x - r.x) / r.x).toBeLessThan(0.01)
    expect(Math.abs(st.r.y - r.y) / r.y).toBeLessThan(0.01)
    expect(Math.abs(st.r.z - r.z) / r.z).toBeLessThan(0.01)
    expect(st.v.x).toBeCloseTo(100, 3)
    expect(st.v.y).toBeCloseTo(200, 3)
    expect(st.v.z).toBeCloseTo(300, 3)
  })

  it('contact: ship rests on the ground, does not fall through', () => {
    const rs = new RapierShip(1000)
    const surface = v3(0, body.radius, 0) // spawn pad (flat)
    rs.seed(shipState(v3(0, body.radius + 20, 0), v3(0, 0, 0)))
    rs.buildGround(body, surface)
    for (let i = 0; i < 240; i++) {
      rs.step(1 / 60, v3(0, -9.8, 0), 0, UPRIGHT)
    }
    const st = rs.state()
    // visual hull bottom (center - SHIP_HALF_HEIGHT) must sit ON the surface,
    // not buried: collider long axis must agree with the thrust/visual axis
    const bottom = st.r.y - SHIP_HALF_HEIGHT
    expect(bottom).toBeGreaterThanOrEqual(body.radius - 0.1)
    expect(bottom).toBeLessThanOrEqual(body.radius + 0.1)
    expect(Math.abs(st.v.y)).toBeLessThan(0.5)
  })

  it('slow fall with a moving frame rests on ground (no CCD tunneling)', () => {
    const rs = new RapierShip(1000)
    rs.seed(shipState(v3(0, body.radius + 200, 0), v3(0, -5, 0)))
    rs.buildGround(body, v3(0, body.radius, 0))
    for (let i = 0; i < 600; i++) rs.step(0.05, v3(0, -9.8, 0), 0, UPRIGHT)
    const st = rs.state()
    const bottom = st.r.y - SHIP_HALF_HEIGHT
    expect(bottom).toBeGreaterThanOrEqual(body.radius - 0.5)
    expect(bottom).toBeLessThanOrEqual(body.radius + 0.5)
    expect(Math.abs(st.v.y)).toBeLessThan(0.5)
  })

  it('ground collider is oriented to the local surface normal', () => {
    const rs = new RapierShip(1000)
    const surface = v3(body.radius, 0, 0) // side of planet: radial = +X
    rs.seed(shipState(v3(body.radius + 20, 0, 0), v3(0, 0, 0)))
    rs.buildGround(body, surface)
    const q = (rs as unknown as { groundCollider: { rotation(): { w: number; x: number; y: number; z: number } } }).groundCollider.rotation()
    const up = quatRotate({ w: q.w, x: q.x, y: q.y, z: q.z }, v3(0, 1, 0))
    expect(up.x).toBeCloseTo(1, 5)
    expect(Math.abs(up.y)).toBeLessThan(1e-5)
    expect(Math.abs(up.z)).toBeLessThan(1e-5)
  })

  it('velocity floating origin: sustained thrust exceeds the engine velocity cap', () => {
    const rs = new RapierShip(1000)
    rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)))
    for (let i = 0; i < 1000; i++) {
      rs.step(0.05, v3(0, 20, 0), 0, IDENTITY) // 50 s * 20 m/s^2 ≈ 1000 m/s
    }
    expect(rs.state().v.y).toBeGreaterThan(400)
    expect(rs.state().v.y).toBeCloseTo(1000, -2)
  })

  it('velocity floating origin: position advances at true speed, not residual', () => {
    const rs = new RapierShip(1000)
    rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)))
    for (let i = 0; i < 1000; i++) {
      rs.step(0.05, v3(0, 20, 0), 0, IDENTITY) // 50 s * 20 m/s^2
    }
    // distance = 0.5*a*t^2 = 25000 m; position must track true speed (~26000),
    // not the 0..300 m/s residual sawtooth (~8500) it had before the frame fix.
    expect(rs.state().r.y).toBeCloseTo(26000, -3)
  })
})