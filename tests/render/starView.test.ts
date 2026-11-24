import { describe, it, expect } from 'vitest'
import { starSpriteScale, STAR_GLOW } from '../../src/render/starView'

describe('starSpriteScale', () => {
  it('sizes the sprite so the core disk subtends the true angular size', () => {
    const R = 6.96e7
    const d = 1.496e10 // 1 game AU
    const scale = starSpriteScale(R)
    expect(scale).toBe(2 * R * STAR_GLOW)
    const core = scale / STAR_GLOW
    const angular = 2 * Math.atan(core / 2 / d)
    expect(angular).toBeCloseTo(0.0093, 4) // ~0.53°, like the real Sun from Earth
  })

  it('scales linearly with radius', () => {
    expect(starSpriteScale(6.0e7)).toBe(2 * 6.0e7 * STAR_GLOW)
  })
})