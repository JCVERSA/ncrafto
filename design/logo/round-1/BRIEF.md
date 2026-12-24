# Nebula Craft — logo brief & round 1

Working files for the identity work. Nothing here is wired into the app yet; the
current `public/favicon.svg` is untouched until a direction is approved.

## Design brief

**Summary**: Nebula Craft is the control deck for self-hosted Minecraft Bedrock
servers — deploy, watch, back up and recover a world from one panel.
**Audience**: server owners and small ops teams who run a VPS or home sandbox;
they meet the mark in a browser tab, the panel header, a README and a Discord avatar.
**Brand adjectives**: precise · calm · dependable · quietly cosmic · hand-built
**Avoid feeling**: playful, corporate, "gamer neon"
**Promise**: your world, under control — the calm centre of the noise.
**Competitive landscape**: hosting and dev-tool marks are dominated by blue/purple
hexagons, orbit rings with a dot, cubes, brackets and gradients. Green on near-black
is rare in the category (≈7–9 % of 1432 library marks), which is where the existing
mint `#9BE6B0` / amber `#FFB875` pair already sits.
**Mark type hypothesis**: abstract symbol or negative-space emblem first (it has to
live at 16 px in a tab), with the letterform kept as a third option.
**Must work on**: favicon 16 px, app icon, panel header, README, one colour, dark UI.
**Constraints**: keep the mint/amber equity and the near-black surface; no gradients,
no filters, no live text in masters; one or two colours only.
**Success criteria**: reads at 16 px, survives one colour, is not mistakable for
another hosting mark, and feels calm rather than loud.
**Assumptions I made** (correct me): name stays "Nebula Craft"; the arch of the
current favicon is equity worth keeping as an option, not a requirement; the mark
must sit on `#141216`.

## Category clichés deliberately avoided

Hexagon outlines, cloud shapes, orbit-with-dot, stacked cubes, terminal `>` ,
gradient meshes, pixel-art blocks / pickaxes (product literalness).

## Round 1 concepts

| # | Name | Type | Idea |
|---|------|------|------|
| A | Core & Ring | abstract | A hard block held still inside an open 45° orbit — the world at the calm centre of the nebula. |
| B | Gate | negative-space emblem | A solid deck with the doorway to the world cut out of it; the arch the brand already owns, filled in. |
| C | Plinth | geometric | One block standing on one rail: the world grounded on its own deck. |

**Decision:** A — Core & Ring, taken through to the full kit in `design/logo/kit/`.
B is the strongest alternative if continuity with the old favicon matters more than
novelty; C loses its rail below ~24 px.

## Files

- `concept-a|b|c.svg` — 256 × 256 masters, one colour, no strokes, no text.
- `concepts.png|svg` — concept sheet with true 64 / 32 / 16 px sizes (greyscale rule).
- `peers.png` — shelf test: A/B/C at 96 px next to four library marks.
- `colour-hint.png`, `mono-mint.svg`, `mint-amber.svg` — how A behaves in the product
  palette on the `#141216` tile (hint only, not a final palette).

## Checks run

`svg_audit.py`: A/B/C — no issues, 1 colour, no gradients/filters/text, 100/100 each.
Rendered and inspected at 384, 96, 64, 32 and 16 px (rsvg/resvg backend).
`preview_sheet.py` HTML was generated but could not be screenshotted here (no headless
Chrome in the sandbox); the size ladder and shelf test were inspected as PNGs instead.

## Not yet done (kit, after a direction is approved)

Final geometry + optical pass, palette with one-colour and reversed cuts, horizontal
and stacked lockups, small-size cut, favicon/app-icon/web-icon set, presentation board
with hosting-relevant mockups, one-page usage guide.
