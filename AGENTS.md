# Luminary Agent Guide

Only what the code does not show. Keep it short.

- If `bun` is not on `PATH`, prefix commands with `mise exec --`.
- Before finishing, run `bun run lint:fix`, `bun run format`, then `bun run check`.
- `src/app.test.ts` is slow because it uses a real browser. Test logic that needs no page elsewhere.

## Rules

- The simulator (`Battle`) decides how combat works. Mirror rule changes in the exact model
  (`battle-state.ts`) with a test, and put rules both need in `battle-rules.ts`.
- Bump `SHARE_VERSION` for any change that makes an existing link decode differently, including a
  ship's starting parts. Only append to the tables in `share-code.ts`.
- Key combat results by fleet ID, never by display name, which can repeat.
- Reuse the `ui-*` classes in `src/ui/styles/`. Components place them but do not restyle them.

## Not Bugs

- The simulator stops at a round cap and credits the defender. The exact model has no cap, and
  credits the defender with battles that never end.
- When a fleet's ship types tie on initiative, the smallest hull fires first. The rules let the
  player choose.
- Enlightened of Lyra's rerolls are not modeled, and Descendants of Draco can fight Ancients.

## Solver

- Limits in `combat-runner.ts` and `exact-combat.ts` were tuned by measurement. Run
  `bun run benchmark:combat` before and after changing them, and do not commit its output.
- All attempts at a battle share one deadline. Do not restart it or retry after a fallback.
- Do not skip damage choices because targets are identical. That has produced wrong odds before.
