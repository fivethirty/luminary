# Luminary Agent Guide

This file is a routing index. Before creating or restyling UI, reuse the tokens and primitives in
`src/ui/styles/`.

## Runtime

- Use Bun 1.4.5 and the tracked `bun.lock`; do not create npm or legacy binary lockfiles.
- If `bun` is not on `PATH`, prefix commands with `mise exec --`, for example
  `mise exec -- bun run test:engine`.
- Do not edit `dist/` or `node_modules/`. Preserve unrelated worktree changes.

## Task Routing

- App startup, routing, persistence wiring, and simulation orchestration: `src/app.ts`.
- Browser state and setup mutations: `src/ui/state.ts`.
- Ship-config equality and fleet legality: `src/ui/ship-config.ts` and `src/ui/fleet-rules.ts`;
  fleet colors, factions, and derived names: `src/ui/fleet-metadata.ts`.
- Share URLs, stored setups, and chat output: `src/ui/share.ts` and `src/ui/storage.ts`.
- UI elements: the matching folder under `src/ui/components/`; keep its HTML, CSS, and tests
  together.
- Mutable combat semantics and phase order: `src/engine/battle.ts`.
- Shared exact/sampled outcome shape: `src/engine/combat-result.ts`.
- Interactive exact/fallback policy and its shared deadline: `src/engine/combat-runner.ts`.
- Exact transitions: `src/engine/battle-state.ts`; graph solving: `win-probability-solver.ts`.
- Dice outcomes and damage assignment: `dice-distribution.ts`, `candidate-enumerator.ts`, and the
  damage planners.

## Contracts

- `Battle` is authoritative for user-visible combat. Mirror semantic changes in the exact model
  and focused contract tests.
- Preserve share-link and stored-setup compatibility from version 3 onward. Versions 1 and 2 are
  rejected on purpose: they carried free-form stats that would now load with wrong odds.
- Every player ship has a blueprint, and its combat `config` is derived from those parts. Do not
  add direct stat editing. NPC ships have no blueprint and render as fixed tiles.
- The app is dark-only; there is no theme setting.
- Fleet order is meaningful: index 0 is the defender, and engagements resolve from the bottom of
  the list upward, with the upper fleet defending.
- Key combat results by `FleetState.id` (the engine's `Fleet.name`), never by display name, which
  can repeat.
- Preserve the state invariant that each fleet has one row/configuration per ship type.
- Reuse a control only when its interaction contract matches. NPC preset pickers are commands
  that add, increment, or swap ships; they are intentionally not ordinary value selects.
- Record new approximations or intentional mutable/exact differences below, with a focused test.

## Intentional Engine Behavior

These are not bugs:

- The mutable engine stops at a round cap and credits the defender. The exact model has unbounded
  rounds and credits any remaining nontermination to the defender.
- When a fleet's own ship types tie on initiative, both engines fire the smallest hull first. The
  rules let the player choose; optimal targeting does not optimize that order.
- Enlightened of Lyra's rerolls are not modeled, and Descendants of Draco are not prevented from
  fighting Ancients.

## Solver Performance

- Caps, cutoffs, and fallbacks in `combat-runner.ts` and `exact-combat.ts` were tuned by
  measurement. Run `bun run benchmark:combat` before and after changing them.
- All interactive tiers share one deadline. Do not restart it per tier or retry an optimal solve
  after the runner has fallen back.
- Do not skip assignment choices because the targets are identical. How damage is split among them
  still matters, and earlier shortcuts produced wrong optimal odds.

## Validation

- After changing source or test files, run `bun run lint:fix` to apply safe oxlint fixes, then
  `bun run format` to apply oxfmt formatting, before final validation.
- Exact solver: `bun run test:solver`; other engine work: `bun run test:engine`.
- UI work: run the nearest component/state test while iterating.
- UI consistency: `bun test src/ui`, which includes the breakpoint-scale check (also included in
  `bun run check`).
- Type and style: `bun run typecheck`, `bun run lint`, and `bun run format:check`.
- Cross-module completion: `bun run check` (includes the production build). Use `bun run build`
  alone for a focused asset/build check.

Use the narrowest command while iterating. Do not commit benchmark output.
