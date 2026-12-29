# Luminary Agent Guide

## Working Here

- If `bun` is not on `PATH`, prefix commands with `mise exec --`.
- While iterating, run the narrowest test: `bun run test:solver` for the exact solver,
  `bun run test:engine` for other engine work, or `bun test src/app.test.ts` for UI.
- `app.test.ts` runs the built app in a real browser, which is slower. Test logic that needs no page
  in its own module instead.
- Before finishing, run `bun run lint:fix`, `bun run format`, then `bun run check`.
- Do not commit benchmark output.

## Layers

- `src/engine` works out the odds, `src/game` holds what Eclipse allows (parts, ships, factions,
  limits, costs), and `src/ui` with `app.ts` draws the page. Imports only go down that list from the
  page: UI uses game and engine, game uses engine, engine uses neither. Lint enforces this.

## Contracts

- Combat rules that both engines need go in `battle-rules.ts`, not in either engine.
- `Battle` is authoritative for the rest of combat. Mirror semantic changes in the exact model
  (`battle-state.ts`) and add a focused contract test.
- Share links are short-lived: only the current version opens. Bump `SHARE_VERSION` for any change
  that would make an existing code decode differently, so old links are rejected, not misread. That
  includes fields, bit widths, reordered tables, and a ship's starting parts.
- New parts, factions, and presets must be appended to the tables in `share-code.ts`.
- A player ship's combat `config` is derived from its blueprint. Do not add direct stat editing.
- Fleet order is meaningful: index 0 is the defender, and engagements resolve from the bottom of
  the list upward, with the upper fleet defending.
- Key combat results by `FleetState.id` (the engine's `Fleet.name`), never by display name, which
  can repeat.
- Reuse the tokens and primitives in `src/ui/styles/`: `ui-button`, `ui-icon-button`, `ui-select`,
  `ui-input`, `ui-panel`, and `ui-add-slot`. Components place these but do not restyle them.
- A card's `ui-card__header` names it; its settings go in a `ui-card__footer`, hidden when empty.
- Pad the sides of a card's contents with `--card-inset`, the inset its header and footer use.
- A fleet lists every ship it can field, in roster order; a quantity of 0 sits out the battle and is
  left out of share links. Do not add ship menus or remove buttons.
- On the home page the URL hash is the battle: every setup change updates it, and no hash means an
  empty battle.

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
