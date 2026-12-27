import { v3 } from '../sim/vec3';
import { createWorld, GAME_AU, type World } from '../sim/world';
import type { Body } from '../sim/body';

const AU = GAME_AU;

// M1 content: Star 1 + home planet 1a. Other bodies added in M2/M3.
export function createM1World(): World {
    const bodies: Body[] = [
        {
            id: 'star1',
            name: 'Star 1',
            kind: 'star',
            mu: 5e19,
            radius: 6.96e7,
            parent: null,
            orbit: null,
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { temperature: 5772 },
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
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: { rho0: 1.2, H: 5000, top: 100000 },
            ocean: { level: 0, color: 0x164a78 },
            appearance: { color: 0x6b8f3a },
        },
    ];
    return createWorld(bodies);
}

// M3 content: home system + two neighboring star systems (flyable destinations).
export function createUniverseWorld(): World {
    const home = createHomeWorld();
    const D = 3000 * AU;
    const a3 = 2.1; // radians, direction of Star 3 in the XY plane
    const extra: Body[] = [
        {
            id: 'star2',
            name: 'Star 2',
            kind: 'star',
            mu: 5e19,
            radius: 6.96e7 * 79,
            parent: null,
            orbit: null,
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { temperature: 12100 * 4 },
            position: v3(D, 0, 0),
        },
        {
            id: '2a',
            name: '2a',
            kind: 'planet',
            mu: 3.986e12,
            radius: 6.371e5,
            parent: 'star2',
            orbit: { a: 10 * AU, e: 0, i: 0, phase0: 0.8 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: { rho0: 1.0, H: 5000, top: 90000 },
            appearance: { color: 0x7f9fc4 },
        },
        {
            id: 'star3',
            name: 'Star 3',
            kind: 'star',
            mu: 4e19,
            radius: 6.0e7,
            parent: null,
            orbit: null,
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { temperature: 9700 },
            position: v3(D * Math.cos(a3), D * Math.sin(a3), 0),
        },
        {
            id: '3a',
            name: '3a',
            kind: 'planet',
            mu: 3.2e12,
            radius: 6.0e5,
            parent: 'star3',
            orbit: { a: 10 * AU, e: 0, i: 0, phase0: 2.0 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { color: 0x9a8fb4 },
        },
    ];
    return createWorld([...home.bodies, ...extra]);
}

// M2 content: the full home system (Star 1 + 1a/1b/1c + moon 1a-1).
export function createHomeWorld(): World {
    const bodies: Body[] = [
        {
            id: 'star1',
            name: 'Star 1',
            kind: 'star',
            mu: 5e19,
            radius: 6.96e7,
            parent: null,
            orbit: null,
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { temperature: 5772 },
            position: v3(0, 0, 0),
        },
        {
            id: '1a',
            name: '1a',
            kind: 'planet',
            mu: 3.986e12,
            radius: 6.371e5,
            parent: 'star1',
            orbit: { a: 1 * AU, e: 0, i: 0, phase0: 0 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: { rho0: 1.2, H: 5000, top: 100000 },
            ocean: { level: 0, color: 0x164a78 },
            appearance: { color: 0x6b8f3a },
        },
        {
            id: '1b',
            name: '1b',
            kind: 'planet',
            mu: 3.0e12,
            radius: 5.7e5,
            parent: 'star1',
            orbit: { a: 1.5 * AU, e: 0, i: 0, phase0: 1.2 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: {
                rho0: 0.075,
                H: 4000,
                top: 60000,
                rayleighBetaScale: [0.375, 0.1125, 0.03],
                mieBetaScale: [0.375, 0.1875, 0.075],
                mieG: 0.6,
            },
            appearance: { color: 0xb48a5a },
        },
        {
            id: '1c',
            name: '1c',
            kind: 'planet',
            mu: 2.0e12,
            radius: 5.0e5,
            parent: 'star1',
            orbit: { a: 2 * AU, e: 0, i: 0, phase0: 2.5 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
            appearance: { color: 0x8a8f99 },
        },
        {
            id: '1a-1',
            name: '1a-1',
            kind: 'moon',
            mu: 4.9e10,
            radius: 1.737e5,
            parent: '1a',
            orbit: { a: 3.844e7, e: 0, i: 0, phase0: 0.5 },
            rotation: { axis: v3(0, 0, 1), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
        },
    ];
    return createWorld(bodies);
}
