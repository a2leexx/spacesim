# AGENTS.md

## Naming: a name must describe what the thing does

Names are the primary documentation. A class, module, function or field must say
what it actually does; if the name needs a comment to explain it, the name is
wrong.

- Name from behaviour, not from where the code was first used. A cache used for
  every body is not `CentralPlanetSurface`; it is `SurfaceMaterialCache`.
- Do not keep an old name after the responsibility changes. Rename the module,
  the class, the file and the tests in the same change.
- Prefer the concrete noun for what is produced or held: `...Cache`,
  `...Provider`, `...View`, `...State`, `...Scheduler`.
- If a rename touches more than the obvious call sites, update every reference
  in `src/` and `tests/`; the build (`tsc --noEmit`) is the check.

## Repository conventions

- Commands: `npm run build` (`tsc --noEmit` + `vite build`), `npm test`
  (vitest), `npm run lint` (eslint), `npm run format` (prettier).
- Tests live in `tests/<area>/` mirroring `src/<area>/`, named after the module
  under test.
- Code, comments and identifiers are English; commit messages and docs may be
  either.
- Formatting is Prettier (`.prettierrc`: 4 spaces, single quotes, 100 columns).
- Comments explain *why*, not *what*; delete comments that only restate the code.
- Do not add dependencies without checking `package.json` first — three.js and
  rapier are the only runtime deps.
