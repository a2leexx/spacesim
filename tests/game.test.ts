import { describe, it, expect, beforeAll } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { v3, len } from '../src/sim/vec3'
import { mapKeys } from '../src/ui/input'
import { computeHud } from '../src/ui/hud'
import { Game } from '../src/game'
import { createM1World } from '../src/content/world'

const MU = 3.986e12
const R = 6.371e5

beforeAll(async () => {
  await RAPIER.init()
})

describe('mapKeys', () => {
  it('maps WASD/QE to attitude rates and Shift/Ctrl/Space to throttle/engine', () => {
    const c = mapKeys(new Set(['KeyW', 'KeyD', 'KeyE', 'ShiftLeft', 'Space']))
    expect(c.pitch).toBe(1)
    expect(c.yaw).toBe(1)
    expect(c.roll).toBe(1)
    expect(c.throttleUp).toBe(true)
    expect(c.engine).toBe(true)
    const d = mapKeys(new Set(['KeyS', 'KeyA', 'KeyQ', 'ControlLeft']))
    expect(d.pitch).toBe(-1)
    expect(d.yaw).toBe(-1)
    expect(d.roll).toBe(-1)
    expect(d.throttleDown).toBe(true)
    expect(d.engine).toBe(false)
  })
})

describe('computeHud', () => {
  it('circular orbit: altitude/apo/peri ≈ 200 km, finite period', () => {
    const r = R + 200e3
    const vc = Math.sqrt(MU / r)
    const h = computeHud(v3(r, 0, 0), v3(0, vc, 0), MU, R)
    expect(h.altitude).toBeCloseTo(200e3, -2)
    expect(h.apoapsis).toBeCloseTo(200e3, -2)
    expect(h.periapsis).toBeCloseTo(200e3, -2)
    expect(h.speed).toBeCloseTo(vc, 3)
    expect(Number.isFinite(h.period)).toBe(true)
  })

  it('hyperbolic escape: apoapsis is Infinity', () => {
    const r = R + 200e3
    const vEsc = Math.sqrt((2 * MU) / r) * 1.2
    const h = computeHud(v3(r, 0, 0), v3(0, vEsc, 0), MU, R)
    expect(h.apoapsis).toBe(Infinity)
  })
})

describe('Game', () => {
  it('spawns the ship on the pad', () => {
    const g = new Game(createM1World())
    expect(g.ship.r.y).toBeCloseTo(R + 3, 0)
    expect(g.warp).toBe(1)
    expect(g.view).toBe('flight')
  })

  it('launch: engine + throttle raises the ship', () => {
    const g = new Game(createM1World())
    const y0 = g.ship.r.y
    g.command.engine = true
    g.ship.throttle = 1
    for (let i = 0; i < 20; i++) g.frame(0.05)
    expect(g.ship.r.y).toBeGreaterThan(y0)
  })

  it('warp > 1 integrates and advances sim time by dtReal*warp', () => {
    const g = new Game(createM1World())
    const r = R + 200e3
    g.ship.r = v3(r, 0, 0)
    g.ship.v = v3(0, Math.sqrt(MU / r), 0)
    g.command.warp = 1 // warp up edge
    g.frame(0.1)
    expect(g.warp).toBe(2)
    expect(g.time).toBeCloseTo(0.2, 6)
  })

  it('under thrust the warp is clamped to 1', () => {
    const g = new Game(createM1World())
    const r = R + 200e3
    g.ship.r = v3(r, 0, 0)
    g.ship.v = v3(0, Math.sqrt(MU / r), 0)
    g.requestedWarp = 10000
    g.command.engine = true
    g.ship.throttle = 1
    g.frame(0.1)
    expect(g.warp).toBe(1)
  })

  it('exiting warp seeds Rapier without a position jump', () => {
    const g = new Game(createM1World())
    const r = R + 200e3
    g.ship.r = v3(r, 0, 0)
    g.ship.v = v3(0, Math.sqrt(MU / r), 0)
    g.command.warp = 1
    g.frame(0.1) // enter warp 2
    const before = g.ship.r
    g.requestedWarp = 1
    g.command.warp = 0
    g.frame(0.1) // exit to warp 1
    expect(g.warp).toBe(1)
    expect(len(g.ship.r)).toBeCloseTo(len(before), -3)
  })
})