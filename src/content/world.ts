import { v3 } from '../sim/vec3'
import { createWorld, type World } from '../sim/world'
import type { Body } from '../sim/body'

// M1 content: Star 1 + home planet 1a. Other bodies added in M2/M3.
export function createM1World(): World {
  const bodies: Body[] = [
    {
      id: 'star1',
      name: 'Star 1',
      kind: 'star',
      mu: 1.327e20,
      radius: 6.96e7,
      parent: null,
      orbit: null,
      spin: 0,
      atmosphere: null,
      position: v3(0, 0, 0),
    },
    {
      id: '1a',
      name: '1a',
      kind: 'planet',
      mu: 3.986e12,
      radius: 6.371e5,
      parent: 'star1',
      orbit: { a: 1.496e10, e: 0, i: 0, phase0: 0 },
      spin: 0,
      atmosphere: { rho0: 1.2, H: 5000, top: 100000 },
    },
  ]
  return createWorld(bodies)
}