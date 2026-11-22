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

const AU = 1.496e10

// M2 content: the full home system (Star 1 + 1a/1b/1c + moon 1a-1).
export function createHomeWorld(): World {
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
      orbit: { a: 10 * AU, e: 0, i: 0, phase0: 0 },
      spin: 0,
      atmosphere: { rho0: 1.2, H: 5000, top: 100000 },
    },
    {
      id: '1b',
      name: '1b',
      kind: 'planet',
      mu: 3.0e12,
      radius: 5.7e5,
      parent: 'star1',
      orbit: { a: 15 * AU, e: 0, i: 0, phase0: 1.2 },
      spin: 0,
      atmosphere: { rho0: 0.3, H: 4000, top: 60000 },
    },
    {
      id: '1c',
      name: '1c',
      kind: 'planet',
      mu: 2.0e12,
      radius: 5.0e5,
      parent: 'star1',
      orbit: { a: 20 * AU, e: 0, i: 0, phase0: 2.5 },
      spin: 0,
      atmosphere: null,
    },
    {
      id: '1a-1',
      name: '1a-1',
      kind: 'moon',
      mu: 4.9e10,
      radius: 1.737e5,
      parent: '1a',
      orbit: { a: 3.844e7, e: 0, i: 0, phase0: 0.5 },
      spin: 0,
      atmosphere: null,
    },
  ]
  return createWorld(bodies)
}