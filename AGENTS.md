# Luminary Agent Guide

## Working Here

- If `bun` is not on `PATH`, prefix commands with `mise exec --`.
- While iterating, run the narrowest test: `bun run test:solver` for the exact solver,
  `bun run test:engine` for other engine work, or the nearest component test for UI.
- Before finishing, run `bun run lint:fix`, `bun run format`, then `bun run check`.
- Do not commit benchmark output.

## Contracts

- `Battle` is authoritative for combat. Mirror semantic changes in the exact model
  (`battle-state.ts`) and add a focused contract test.
- Preserve share-link and stored-setup compatibility from version 3 onward. Versions 1 and 2 are
  rejected on purpose: they carried free-form stats that would now load with wrong odds.
- Version 4 links are bit-packed in `share-code.ts`. Its tables are append-only, and new parts,
  factions, and presets must be added there. Changing a field or a ship's starting parts needs a
  new version.
- A player ship's combat `config` is derived from its blueprint. Do not add direct stat editing.
- Fleet order is meaningful: index 0 is the defender, and engagements resolve from the bottom of
  the list upward, with the upper fleet defending.
- Key combat results by `FleetState.id` (the engine's `Fleet.name`), never by display name, which
  can repeat.
- Reuse the tokens and primitives in `src/ui/styles/`. NPC preset pickers are commands that add,
  increment, or swap ships; do not turn them into ordinary value selects.

## Intentional Engine Behavior

These are not bugs. Record new approximations or mutable/exact differences here, with a focused test.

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
