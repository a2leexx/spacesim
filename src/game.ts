import { v3, add, sub, scale, len, norm } from './sim/vec3'
import {
  createWorld,
  bodyPosition,
  bodyVelocity,
  dominantBody,
  type World,
} from './sim/world'
import { accelerationAt } from './sim/gravity'
import { dragAccel } from './sim/atmosphere'
import { integrate } from './sim/integrator'
import { clampWarp, WARP_STEPS } from './sim/timewarp'
import { integrateAttitude, quatFromAxisAngle, type ShipState } from './sim/ship'
import type { Body } from './sim/body'
import { RapierShip, SHIP_HALF_HEIGHT } from './physics/rapierShip'
import { defaultCommand, type Command } from './ui/input'
import { computeHud, type HudValues } from './ui/hud'
import type { SceneManager } from './render/scene'

const ATTITUDE_RATE = 1.0 // rad/s at full deflection
// Rapier owns the ship at x1 within a body's vicinity (velocity floating origin
// keeps local speed small). Far cruise uses the float64 integrator (f32-safe).
const SURFACE_ALT = 1e6

function nextWarpStep(current: number, dir: number): number {
  let i = WARP_STEPS.indexOf(current)
  if (i < 0) i = 0
  i = Math.min(WARP_STEPS.length - 1, Math.max(0, i + dir))
  return WARP_STEPS[i]
}

// Ship state is stored in the inertial world frame. Near a surface at x1 the
// ship is handed to Rapier in a planet-centered co-moving local frame; in cruise
// (or on warp) it is propagated by float64 leapfrog in the summed field.
export class Game {
  readonly fullWorld: World
  central: Body
  private dynWorld: World
  private rapier: RapierShip
  private rapierActive = false
  private rapierCentralId: string
  ship: ShipState
  time = 0
  warp = 1
  requestedWarp = 1
  view: 'flight' | 'map' = 'flight'
  command: Command = defaultCommand()
  target: Body | null = null
  private scene: SceneManager | null

  constructor(world: World, scene: SceneManager | null = null) {
    this.fullWorld = world
    this.scene = scene
    this.central = world.byId.get('1a')!
    this.rapierCentralId = this.central.id
    this.dynWorld = this.makeDynWorld(this.central)
    this.rapier = new RapierShip(1000)

    const planetPos = bodyPosition(world, this.central.id, 0)
    const planetVel = bodyVelocity(world, this.central.id, 0)
    const localR = v3(0, this.central.radius + SHIP_HALF_HEIGHT, 0)
    this.ship = {
      r: add(planetPos, localR),
      v: planetVel,
      attitude: quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2), // thrust (+Z) up (+Y)
      omega: v3(0, 0, 0),
      throttle: 0,
      thrustAccel: 30,
      mass: 1000,
      dragCoef: 0.0005, // Cd*A/m; higher values make the atmosphere a wall below orbit speed
    }
    this.rapier.seed({ ...this.ship, r: localR, v: v3(0, 0, 0) })
    this.rapier.buildGround(this.central, v3(0, this.central.radius, 0))
    this.rapierActive = true
  }

  private makeDynWorld(b: Body): World {
    return createWorld([{ ...b, parent: null, orbit: null, position: v3(0, 0, 0) }])
  }

  frame(dtReal: number): void {
    const cmd = this.command
    if (cmd.throttleUp) this.ship.throttle = Math.min(1, this.ship.throttle + dtReal)
    if (cmd.throttleDown) this.ship.throttle = Math.max(0, this.ship.throttle - dtReal)
    if (cmd.fullThrottle) this.ship.throttle = 1
    if (cmd.cut) this.ship.throttle = 0
    if (cmd.warp > 0) this.requestedWarp = nextWarpStep(this.requestedWarp, 1)
    if (cmd.warp < 0) this.requestedWarp = nextWarpStep(this.requestedWarp, -1)
    if (cmd.map) this.view = this.view === 'flight' ? 'map' : 'flight'

    const omega = v3(cmd.pitch * ATTITUDE_RATE, cmd.yaw * ATTITUDE_RATE, cmd.roll * ATTITUDE_RATE)
    this.ship.attitude = integrateAttitude(this.ship.attitude, omega, dtReal)

    const dom = dominantBody(this.fullWorld, this.ship.r, this.time)
    this.central = dom
    const planetPos = bodyPosition(this.fullWorld, dom.id, this.time)
    const planetVel = bodyVelocity(this.fullWorld, dom.id, this.time)
    const alt = len(sub(this.ship.r, planetPos)) - dom.radius
    const underThrust = this.ship.throttle > 0
    const warp = clampWarp(this.requestedWarp, alt, underThrust)
    const useRapier = warp === 1 && dom.kind !== 'star' && alt < SURFACE_ALT

    if (useRapier) {
      if (!this.rapierActive || this.rapierCentralId !== dom.id) {
        this.dynWorld = this.makeDynWorld(dom)
        const lr = sub(this.ship.r, planetPos)
        const lv = sub(this.ship.v, planetVel)
        this.rapier.seed({ ...this.ship, r: lr, v: lv })
        this.rapier.buildGround(dom, scale(norm(lr), dom.radius))
        this.rapierActive = true
        this.rapierCentralId = dom.id
      }
      const cur = this.rapier.state()
      const localAlt = len(cur.r) - dom.radius
      const g = accelerationAt(this.dynWorld, cur.r, this.time)
      const drag = dragAccel(dom.atmosphere, localAlt, cur.v, this.ship.dragCoef)
      const accelWorld = add(g, drag)
      const thrustAccel = this.ship.throttle * this.ship.thrustAccel
      this.rapier.step(dtReal, accelWorld, thrustAccel, this.ship.attitude)
      const st = this.rapier.state()
      this.time += dtReal
      const ppNew = bodyPosition(this.fullWorld, dom.id, this.time)
      const pvNew = bodyVelocity(this.fullWorld, dom.id, this.time)
      this.ship.r = add(ppNew, st.r)
      this.ship.v = add(pvNew, st.v)
      this.ship.attitude = st.attitude
      // The 200 m ground patch is local; recenter it under the ship when it
      // travels laterally, otherwise sideways flight leaves the patch and falls
      // through. Rebuild well inside the patch half-span (100 m).
      const surfaceNow = scale(norm(sub(this.ship.r, ppNew)), dom.radius)
      if (len(sub(surfaceNow, this.rapier.groundCenter())) > 60) {
        this.rapier.buildGround(dom, surfaceNow)
      }
    } else {
      this.rapierActive = false
      const effThrottle = warp === 1 ? this.ship.throttle : 0
      const res = integrate(
        this.fullWorld,
        { ...this.ship, throttle: effThrottle },
        this.time,
        this.time + dtReal * warp,
      )
      this.ship.r = res.r
      this.ship.v = res.v
      this.time = res.t
    }

    this.warp = warp
    this.scene?.render(this)
    this.command.warp = 0
    this.command.fullThrottle = false
    this.command.cut = false
    this.command.map = false
  }

  // HUD elements are relative to the central body, not the inertial frame.
  hudValues(): HudValues {
    const cPos = bodyPosition(this.fullWorld, this.central.id, this.time)
    const cVel = bodyVelocity(this.fullWorld, this.central.id, this.time)
    return computeHud(
      sub(this.ship.r, cPos),
      sub(this.ship.v, cVel),
      this.central.mu,
      this.central.radius,
    )
  }
}