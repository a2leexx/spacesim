import { add, scale, dist, type Vec3 } from './vec3'
import { dominantBody, bodyPosition, type World } from './world'
import { shipAccel, type ShipState } from './ship'

export interface StateVector {
  r: Vec3
  v: Vec3
}

// Kick-drift-kick leapfrog. accel may depend on position and time.
export function leapfrogStep(
  r: Vec3,
  v: Vec3,
  t: number,
  dt: number,
  accel: (r: Vec3, t: number) => Vec3,
): StateVector {
  const a0 = accel(r, t)
  const vh = add(v, scale(a0, dt / 2))
  const rn = add(r, scale(vh, dt))
  const a1 = accel(rn, t + dt)
  const vn = add(vh, scale(a1, dt / 2))
  return { r: rn, v: vn }
}

// Propagate the ship over [t0, t1] with adaptive substeps (used on timewarp).
export function integrate(
  world: World,
  ship: ShipState,
  t0: number,
  t1: number,
  maxSubsteps = 100000,
): StateVector & { t: number } {
  let r = ship.r
  let v = ship.v
  let t = t0
  let steps = 0
  while (t < t1 && steps < maxSubsteps) {
    const dom = dominantBody(world, r, t)
    const d = dist(r, bodyPosition(world, dom.id, t))
    const timescale = Math.sqrt((d * d * d) / dom.mu)
    const dt = Math.min(0.02 * timescale, t1 - t)
    if (dt <= 0) break
    const vAt = v
    const next = leapfrogStep(r, v, t, dt, (rr, tt) =>
      shipAccel(world, { ...ship, r: rr, v: vAt }, tt),
    )
    r = next.r
    v = next.v
    t += dt
    steps++
  }
  return { r, v, t }
}