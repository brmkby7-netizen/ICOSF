---
name: nested-corners
description: Concentric border radius for nested rounded elements. Use whenever a rounded element sits inside another rounded element (a button in a card, a segment in a segmented control, a chip in a panel, a bar in a sheet) or when changing a border-radius, padding or border on either. inner = outer - padding - border, floored at outer / 2, eased back for large padding.
---

# Nested Rounded Corners — Instructions for Claude Code

Source: @ariakitjs reel on nested corner radius (transcribed 2026-11-30).
Drop this section into your project's `CLAUDE.md` or rules file so nested
components always get their radii right.

## The rule

When one rounded element sits inside another (a button inside a card, a chip
inside a panel), **do not give them the same border-radius**. Nested corners
must be **concentric** — the inner and outer corners share the same center
point. Equal radii leave a wider gap in the corner than on the sides, and the
UI looks off even when you can't say why.

## Formula

```
innerRadius = outerRadius - padding - borderWidth
```

- `outerRadius` — the outer element's border-radius, measured from its
  outside edge
- `padding` — the gap between the outer and inner element
- `borderWidth` — the inner element's border width (0 if it has none)

Worked examples:

| Card radius | Padding | Border | Button radius |
| ----------- | ------- | ------ | ------------- |
| 12px        | 4px     | 0      | 8px           |
| 12px        | 4px     | 1px    | 7px           |
| 16px        | 6px     | 1px    | 9px           |
| 24px        | 8px     | 0      | 16px          |

Recompute with the same formula whenever the radius, padding, or border
changes. It holds for any values — as long as the padding is small (see
exception below).

## The exception — large padding

The subtraction only works for small paddings. If the formula would push the
inner radius below **half the outer radius**, stop subtracting:

1. **Floor:** never let the inner radius go below `outerRadius / 2`
   (e.g. 6px for a 12px card).
2. **Ease back:** past that point, as padding keeps growing, ease the inner
   radius back up toward the inner element's own radius.
3. **Fully restored:** at `padding = 2 × outerRadius`, the inner radius is
   back to its own radius.

Below the floor the two corners stop reading as a pair, so the floor is a
hard minimum, not a suggestion.

## Helper

Use this when computing radii in code instead of hardcoding them:

```ts
/**
 * Nested corner radius (concentric border radius).
 * inner = outer - padding - border, floored at outer / 2, then eased back
 * to the element's own radius by padding = 2 * outer.
 */
export function nestedRadius(outer: number, padding: number, border = 0): number {
  const raw = outer - padding - border;
  const floor = outer / 2;
  if (raw >= floor) return Math.max(raw, 0);

  // Past the floor: ease from `floor` back to the element's own radius.
  const start = Math.max(0, outer / 2 - border); // padding where raw hits the floor
  const end = 2 * outer;                          // padding where radius is fully restored
  const t = Math.min(1, Math.max(0, (padding - start) / (end - start)));
  const eased = t * t * (3 - 2 * t);              // smoothstep
  return floor + (outer - floor) * eased;
}
```

Note: the linear part (`outer - padding - border`) and the floor at
`outer / 2` are exact from the source. The smooth ease-back curve is an
implementation of the graph shown in the video, not an exact spec — any
smooth interpolation from the floor back to the element's own radius is
acceptable.

## Checklist (verify before finishing any nested component)

- [ ] Inner radius computed with the formula, never copied from the outer
      element
- [ ] Border width subtracted (even a 1px border breaks the alignment)
- [ ] Floor applied: inner radius is never below half the outer radius
- [ ] For large padding, radius eases back instead of shrinking to zero
- [ ] Visual check: the gap between the two corners looks even all the way
      around, not wider in the corner
