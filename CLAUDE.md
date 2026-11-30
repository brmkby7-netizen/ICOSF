# Project rules

## Nested rounded corners

When a rounded element sits inside another rounded element, its radius must be concentric with the outer one:
`inner = outer - padding - border`, never below `outer / 2`, easing back to the element's own radius as the
padding grows to `2 × outer`. Never copy the outer radius onto the inner element. Full rule, helper and
checklist: `.claude/skills/nested-corners/SKILL.md` (use that skill for any border-radius change).

In `quran-app/css/styles.css` nested radii are written as `calc()` from the outer element's token
(for example `calc(var(--r-card) - 4px)`), so they stay concentric if the outer radius changes.

Applied in Hifz (`--r-inset: 9.5px` = nestedRadius(12px card, 16px inset); `--r-sheet` for sheets). One
exception: on/off switches keep their capsule shape, since the capsule is the control itself, not a box
inside a card. An element too small to reach the computed radius gets a full curve (e.g. 12px swatches → 50%).
