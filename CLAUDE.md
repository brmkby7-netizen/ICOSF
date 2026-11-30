# Project rules

## Nested rounded corners

When a rounded element sits inside another rounded element, its radius must be concentric with the outer one:
`inner = outer - padding - border`, never below `outer / 2`, easing back to the element's own radius as the
padding grows to `2 × outer`. Never copy the outer radius onto the inner element. Full rule, helper and
checklist: `.claude/skills/nested-corners/SKILL.md` (use that skill for any border-radius change).

In `quran-app/css/styles.css` nested radii are written as `calc()` from the outer element's token
(for example `calc(var(--r-card) - 4px)`), so they stay concentric if the outer radius changes.

Applied in Hifz, with the skill's visual check as the standard (the gap must look even all the way round):
- Something painted in a card's corner keeps the **same gap on both sides** of the corner, and that gap is
  small: `--corner-gap: 6px`, so its radius is `--r-inset: calc(var(--r-card) - var(--corner-gap))` = 6px
  (favorite chips, the Revise buttons, the Download button, the "Play around this ayah" card).
- Don't rely on the large-padding allowance where an element visibly sits in a corner: at 12–16px from a 12px
  corner no radius looks concentric. Either bring it to the corner gap, or drop its shape (the surah numbers
  and ayah numbers are plain numbers for this reason).
- Exempt: on/off switches (the capsule is the control) and full circles (dots, round icons have no corner).
- Check with a measured pass over every screen at phone and desktop width, not by eye alone.
