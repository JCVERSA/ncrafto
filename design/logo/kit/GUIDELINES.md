# Nebula Craft — logo guidelines

One page, for anyone touching the brand. Masters live in `design/logo/kit/`; the
files the product actually loads are in `public/`.

## 1. The logo

**Idea:** a hard block held still inside an open orbit — the world you host at the
calm centre of the nebula. The ring is opened by exactly 45° with radial cut ends;
the square core's top-right corner points into that opening.

**Mark type:** abstract symbol (primary), with a wordmark-only version for text-led
surfaces.

| Version | File | Use |
|---|---|---|
| Horizontal lockup | `kit/ncraft-lockup-horizontal.svg` | default on light grounds |
| Horizontal, dark ground | `kit/ncraft-lockup-horizontal-dark.svg` | README, hero panels, social |
| Horizontal, one colour | `kit/ncraft-lockup-horizontal-ink.svg` | single-colour print, embroidery |
| Stacked | `kit/ncraft-lockup-stacked.svg` | square-ish spaces, merch |
| Symbol | `kit/ncraft-symbol.svg` | app header, avatars |
| Symbol, small cut | `kit/ncraft-symbol-small.svg` | anything ≤ 32 px |
| Wordmark | `kit/ncraft-wordmark.svg` | text-led contexts only |
| App / favicon | `kit/web/*` (also copied into `public/`) | tabs, PWA, iOS |
| Repo asset family | `public/assets/nebula-craft-*` | README, docs, in-app mark — the files the product and docs actually load |

The wordmark is Space Grotesk 700 (SIL OFL 1.1), shaped with HarfBuzz, tracked
+0.032 em and converted to outlines. **Do not retype it** — the outlines are the
master, and there is no font dependency in any delivered file.

## 2. Construction

256 × 256 canvas, 8-unit system:

- ring — outer radius 104, inner radius 72 (32 units thick), centre 128/128
- opening — a 45° sector removed, centred at −45°, ends cut radially
- core — 72 × 72 square, corner radius 16, axis-aligned on the ring's centre
- small cut (≤ 32 px) — ring 108/64, opening 60°, core 84 with radius 20

Optical notes: the ring's centroid sits off-centre because of the opening, but the
core stays on the geometric centre — that keeps the "eye" of the ring readable.
The small cut is a separate drawing, not a scaled one, because the 32-unit ring and
the 21-unit corner gap close up at 16 px.

## 3. Clear space and minimum size

Clear space = **½ the ring's outer radius** (52 of 256 units) on all sides, measured
from the artwork, scaling with it. Never a fixed millimetre value.

| Version | Screen | Print |
|---|---|---|
| Horizontal lockup | 120 px wide | 32 mm wide |
| Symbol | 16 px (use the small cut below 32 px) | 6 mm |
| App icon | 32 px | — |

## 4. Colour

| Name | HEX | RGB | CMYK (approx.) | Role |
|---|---|---|---|---|
| Void | `#0B0912` | 11, 9, 18 | 39 / 50 / 0 / 93 | app background |
| Surface | `#141216` | 20, 18, 22 | 9 / 18 / 0 / 91 | tiles, icon field |
| Moss | `#9BE6B0` | 155, 230, 176 | 33 / 0 / 23 / 10 | primary mark |
| Amber | `#FFB875` | 255, 184, 117 | 0 / 28 / 54 / 0 | core accent |
| Ivoire | `#F0EAF2` | 240, 234, 242 | 1 / 3 / 0 / 5 | reversed mark + type |
| Ink | `#141216` | 20, 18, 22 | 9 / 18 / 0 / 91 | light-ground mark |
| Moss Deep | `#2F7A57` | 47, 122, 87 | 62 / 0 / 29 / 52 | light-ground one-colour |

Measured contrast: Moss on Surface **12.7:1**, Amber on Surface **11.0:1**,
Moss on white **1.5:1** — so the mint mark or mint type never sits on white. On
light grounds use Ink, or Moss Deep (`#2F7A57`, 5.2:1) for one-colour print.

Ivoire is the official reversed tint (it is the repo's established value and replaces the
pure #FFFFFF used in the first draft of this kit). Approved pairs: mint + amber on Surface
or Void · mint (one colour) on Surface · Ink on white · Ivoire on Surface. Pure #FFFFFF may
stand in for Ivoire in CMYK print. No gradients, no shadows, no outline effects.

## 5. Typography

- Display and headlines: **Space Grotesk** (700 / 500), product-wide UI face.
- Data, console, code: **JetBrains Mono**.
- Web fallback: `system-ui, -apple-system, sans-serif` / `ui-monospace, monospace`.
- Licence: both are SIL OFL 1.1 — fine for logos and for embedding as outlines.

## 6. Don'ts

Don't stretch, squash or rotate; don't recolour outside the palette; don't add
shadow, glow, outline or gradient; don't retype or re-track the wordmark; don't
rearrange lockup parts or change the mark-to-wordmark ratio; don't put the mark on
a busy photo without the Surface tile behind it; don't redraw the ring with a
different opening angle (45°, or 60° only in the small cut).

## 7. Where the brand is installed

`public/favicon.svg`, `public/favicon-16x16.png`, `favicon-32x32.png`,
`favicon-48x48.png`, `favicon.ico`, `public/apple-touch-icon.png`,
`public/icon-192.png`, `public/icon-512.png`, `public/icon-maskable-512.png`,
`public/site.webmanifest` (linked from `index.html`), and the in-app mark at
`public/assets/nebula-craft-mark.svg` used by `src/components/NebulaBrandMark.tsx`.

## 8. Open items

Trademark clearance has **not** been run — do a professional search before public
launch. Print masters are SVG only; export CMYK PDF/EPS from a vector editor when a
printer asks for it (spot colour suggestion for Moss: Pantone 351 CP, verify against
a physical swatch).
