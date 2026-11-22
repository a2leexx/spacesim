import { v3, add, scale, len, norm } from './sim/vec3'
import { createWorld, type World } from './sim/world'
import { accelerationAt } from './sim/gravity'
import { dragAccel } from './sim/atmosphere'
import { integrate } from './sim/integrator'
import { clampWarp, WARP_STEPS } from './sim/timewarp'
import {
  integrateAttitude,
  quatFromAxisAngle,
  type ShipState,
} from './sim/ship'
import type { Body } from './sim/body'
import { RapierShip, SHIP_HALF_HEIGHT } from './physics/rapierShip'
import { defaultCommand, type Command } from './ui/input'
import type { SceneManager } from './render/scene'

const ATTITUDE_RATE = 1.0 // rad/s at full deflection

function nextWarpStep(current: number, dir: number): number {
  let i = WARP_STEPS.indexOf(current)
  if (i < 0) i = 0
  i = Math.min(WARP_STEPS.length - 1, Math.max(0, i + dir))
  return WARP_STEPS[i]
}

export class Game {
  readonly fullWorld: World
  readonly central: Body
  private dynWorld: World
  private rapier: RapierShip
  ship: ShipState
  time = 0
  warp = 1
  requestedWarp = 1
  view: 'flight' | 'map' = 'flight'
  command: Command = defaultCommand()
  private scene: SceneManager | null

  // M1 ruling: planet-centered dynamics (central body fixed at origin).
  // Full moving-body inertial transfers arrive with M2.
  constructor(world: World, scene: SceneManager | null = null) {
    this.fullWorld = world
    this.scene = scene
    this.central = world.byId.get('1a')!
    this.dynWorld = createWorld([
      { ...this.central, parent: null, orbit: null, position: v3(0, 0, 0) },
    ])
    this.rapier = new RapierShip(1000)
    this.ship = {
      r: v3(0, this.central.radius + SHIP_HALF_HEIGHT, 0),
      v: v3(0, 0, 0),
      attitude: quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2), // thrust (+Z) points up (+Y)
      omega: v3(0, 0, 0),
      throttle: 0,
      thrustAccel: 30,
      mass: 1000,
      dragCoef: 0.01,
    }
    this.rapier.seed(this.ship)
    this.rapier.buildGround(this.central, v3(0, this.central.radius, 0))
  }

  frame(dtReal: number): void {
    const cmd = this.command
    if (cmd.throttleUp) this.ship.throttle = Math.min(1, this.ship.throttle + dtReal)
    if (cmd.throttleDown) this.ship.throttle = Math.max(0, this.ship.throttle - dtReal)
    if (cmd.warp > 0) this.requestedWarp = nextWarpStep(this.requestedWarp, 1)
    if (cmd.warp < 0) this.requestedWarp = nextWarpStep(this.requestedWarp, -1)
    if (cmd.map) this.view = this.view === 'flight' ? 'map' : 'flight'

    const omega = cmd.killRot
      ? v3(0, 0, 0)
      : v3(cmd.pitch * ATTITUDE_RATE, cmd.yaw * ATTITUDE_RATE, cmd.roll * ATTITUDE_RATE)
    this.ship.attitude = integrateAttitude(this.ship.attitude, omega, dtReal)

    const alt = len(this.ship.r) - this.central.radius
    const underThrust = cmd.engine && this.ship.throttle > 0
    const warp = clampWarp(this.requestedWarp, alt, underThrust)
    const prevWarp = this.warp

    if (warp > 1) {
      const res = integrate(
        this.dynWorld,
        { ...this.ship, throttle: 0 },
        this.time,
        this.time + dtReal * warp,
      )
      this.ship.r = res.r
      this.ship.v = res.v
      this.time = res.t
    } else {
      if (prevWarp > 1) {
        this.rapier.seed(this.ship)
        this.rapier.buildGround(this.central, scale(norm(this.ship.r), this.central.radius))
      }
      const g = accelerationAt(this.dynWorld, this.ship.r, this.time)
      const drag = dragAccel(this.central.atmosphere, alt, this.ship.v, this.ship.dragCoef)
      const accelWorld = add(g, drag)
      const thrustAccel = (cmd.engine ? this.ship.throttle : 0) * this.ship.thrustAccel
      this.rapier.step(dtReal, accelWorld, thrustAccel, this.ship.attitude)
      const st = this.rapier.state()
      this.ship.r = st.r
      this.ship.v = st.v
      this.ship.attitude = st.attitude
      this.time += dtReal
    }

    this.warp = warp
    this.scene?.render(this)
    this.command.warp = 0
    this.command.killRot = false
    this.command.map = false
  }
}