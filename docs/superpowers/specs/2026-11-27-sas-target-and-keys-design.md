# SAS relative to target and independent direction keys

## Intent
Make every directional SAS mode use the selected target as its reference, and stop SAS keybindings from changing throttle.

## Behavior
- With a selected target, prograde/retrograde use ship velocity relative to that target; normal/antinormal and radial out/in use the corresponding target-relative orbital basis.
- Without a target, all modes retain the current dominant-body reference.
- Use `G/H` for prograde/retrograde, `N/B` for normal/antinormal, and `R/F` for radial out/in. Shift remains throttle-up only.
- Update the on-screen control help accordingly.

## Approaches
- Selected: six dedicated direction keys. They avoid throttle conflicts and make both directions directly accessible.
- Rejected: Alt as a replacement modifier. It still introduces a modifier dependency and possible browser/OS shortcuts.
- Rejected: changing only prograde/retrograde to target-relative. All six modes must consistently use the selected target.

## Implementation scope
Pass the selected target's position and velocity into the existing SAS target calculation in `Game`, with dominant-body fallback. Update input mappings, help text, and existing unit tests. No new dependencies or SAS controller changes are needed.
