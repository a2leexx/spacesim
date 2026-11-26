import { describe, expect, it } from 'vitest'
import { Input } from '../../src/ui/input'

const keyEvent = (code: string, shiftKey = false, repeat = false): KeyboardEvent => {
  const event = new Event('keydown')
  Object.defineProperties(event, {
    code: { value: code },
    shiftKey: { value: shiftKey },
    repeat: { value: repeat },
  })
  return event as KeyboardEvent
}

describe('Input orbit SAS keys', () => {
  it('maps G/N/R and Shift to the six directions', () => {
    const input = new Input()
    const target = new EventTarget()
    input.attach(target as unknown as Window)
    const cases = [
      ['KeyG', false, 'prograde'],
      ['KeyG', true, 'retrograde'],
      ['KeyN', false, 'normal'],
      ['KeyN', true, 'antinormal'],
      ['KeyR', false, 'radial-out'],
      ['KeyR', true, 'radial-in'],
    ] as const
    for (const [code, shift, mode] of cases) {
      target.dispatchEvent(keyEvent(code, shift))
      expect(input.consume().sasMode).toBe(mode)
    }
  })

  it('ignores repeated keydown events for orbit modes', () => {
    const input = new Input()
    const target = new EventTarget()
    input.attach(target as unknown as Window)
    target.dispatchEvent(keyEvent('KeyG'))
    expect(input.consume().sasMode).toBe('prograde')
    target.dispatchEvent(keyEvent('KeyG', false, true))
    expect(input.consume().sasMode).toBeNull()
  })
})
