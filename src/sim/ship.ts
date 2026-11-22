import { v3, add, scale, cross, dist, type Vec3 } from './vec3'
import { accelerationAt } from './gravity'
import { dominantBody, bodyPosition, type World } from './world'
import { dragAccel } from './atmosphere'

export interface Quat {
  w: number
  x: number
  y: number
  z: number
}

export interface ShipState {
  r: Vec3
  v: Vec3
  attitude: Quat
  omega: Vec3
  throttle: number // 0..1
  thrustAccel: number // max acceleration at full throttle (m/s^2)
  mass: number
  dragCoef: number // Cd * A / m
}

export const IDENTITY_QUAT: Quat = { w: 1, x: 0, y: 0, z: 0 }

// Ship thrust axis is local +Z.
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const qv = v3(q.x, q.y, q.z)
  const t = scale(cross(qv, v), 2)
  return add(add(v, scale(t, q.w)), cross(qv, t))
}

export function shipAccel(world: World, ship: ShipState, t: number): Vec3 {
  const g = accelerationAt(world, ship.r, t)
  const thrust = scale(
    quatRotate(ship.attitude, v3(0, 0, 1)),
    ship.throttle * ship.thrustAccel,
  )
  const dom = dominantBody(world, ship.r, t)
  const alt = dist(ship.r, bodyPosition(world, dom.id, t)) - dom.radius
  const drag = dragAccel(dom.atmosphere, alt, ship.v, ship.dragCoef)
  return add(add(g, thrust), drag)
}