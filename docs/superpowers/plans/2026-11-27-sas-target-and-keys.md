# SAS Target Reference and Direction Keys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make all six directional SAS modes target-relative when a target is selected and replace Shift-modified SAS bindings with dedicated keys.

**Architecture:** `Game` will choose either the selected target or dominant body as the position/velocity reference before calling the unchanged `orbitSasTarget`. `Input` will map six keys directly to the six existing `OrbitSasMode` values.

**Tech Stack:** TypeScript, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-27-sas-target-and-keys-design.md`

## Global Constraints

- With a selected target, every directional SAS mode uses that target's position and velocity.
- Without a target, retain the dominant-body reference.
- Use `G/H`, `N/B`, and `R/F`; Shift remains throttle-up only.
- No new dependencies or SAS controller changes.

## Review Focus

- A target distinct from the dominant body must affect all six directions; test representative modes from all three pairs in `tests/game.test.ts`.
- No selected target must preserve existing behavior; test the existing dominant-body tracking cases in `tests/game.test.ts`.
- Pressing an opposite-direction key must not set throttle-up; test key events and `consume()` together in `tests/ui/input.test.ts`.
- Repeated direction keys must retain the existing SAS toggle behavior; retain and update `tests/ui/input.test.ts`.
- Degenerate target-relative bases must preserve the previous SAS attitude target; extend `tests/game.test.ts`.

---

### Task 1: Target-relative SAS

**Files:**
- Modify: `src/game.ts:113-124`
- Test: `tests/game.test.ts`

**Interfaces:**
- Consumes: `Game.target: Body | null`, `bodyPosition(world, id, time)`, `bodyVelocity(world, id, time)`, `orbitSasTarget(mode, r, v)`.
- Produces: Target-relative `Game.sasTarget` behavior without changing public signatures.

- [ ] **Step 1: Write failing tests**
  Add a game test with a selected target distinct from the dominant body and assert the nose direction for `prograde`, `normal`, and `radial-out` against `orbitSasTarget` computed from target-relative position and velocity. Add a degenerate target-relative basis test asserting the prior attitude target is retained. Keep the existing no-target tracking tests unchanged.

- [ ] **Step 2: Run tests to verify the new target-reference test fails**
  Run: `npx vitest run tests/game.test.ts`
  Expected: existing tests pass; new target-relative direction test fails because the dominant body is still used.

- [ ] **Step 3: Select the SAS reference body**
  In `Game.frame`, choose `this.target ?? dom` for SAS reference position and velocity, leaving `dom` unchanged for physics, altitude, and rendering behavior. Pass ship-minus-reference position and velocity to `orbitSasTarget`.

- [ ] **Step 4: Run target and game tests**
  Run: `npx vitest run tests/game.test.ts tests/sim/sas.test.ts`
  Expected: PASS.

### Task 2: Dedicated SAS direction keys

**Files:**
- Modify: `src/ui/input.ts:14,68-70`
- Modify: `src/main.ts:17`
- Test: `tests/ui/input.test.ts`

**Interfaces:**
- Consumes: Existing `Command.sasMode: OrbitSasMode | null` and `Input.consume(): Command`.
- Produces: Direct mappings `G=prograde`, `H=retrograde`, `N=normal`, `B=antinormal`, `R=radial-out`, `F=radial-in`.

- [ ] **Step 1: Update tests to specify direct key mappings**
  Replace Shift-based cases with the six direct key events. Assert each `consume().sasMode`, assert opposite-direction keys leave `throttleUp` false, and retain the repeated-key toggle test using two `G` events.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run tests/ui/input.test.ts`
  Expected: new direct-key mappings fail under the old Shift-based input handling.

- [ ] **Step 3: Implement direct mappings and update help**
  Map the six `KeyboardEvent.code` values directly without reading `e.shiftKey`. Update the command comment and help text to show `G/H pro/retro`, `N/B normal/anti`, and `R/F radial out/in`; leave Shift/Ctrl throttle bindings unchanged.

- [ ] **Step 4: Run all verification**
  Run: `npm test -- --run && npm run build`
  Expected: all tests PASS and the production build succeeds.
