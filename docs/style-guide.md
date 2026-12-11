# Style guide

The look is a night instrument: Cardano's blue taken from deep ink up to electric cobalt, drawn with hairlines and plates. The chrome stays quiet so the one bright element on each screen reads at once.

## Principles

1. **One bright element per screen.** The overview's plate stack and the TVL chart carry the colour and light. Navigation, buttons, tables and labels stay in the ink ramp.
2. **One accent.** Cobalt marks the primary action, the selection and the data that matters. Nothing else is blue.
3. **Hairlines, not shadows.** On dark surfaces, depth is a surface step and a 9% white border. Shadows are for floating layers only.
4. **Say what is true.** Every figure shows its source and age; every illustration shows an idea of the product (the plate stack is the vault's rules).

## Colour

Tokens live in `packages/ui/src/styles/globals.css` as OKLCH variables and are exposed to Tailwind (`bg-card`, `text-muted-foreground`, `border-border`).

| Role | Dark | Use |
| --- | --- | --- |
| `background` | ink 14% | page |
| `sidebar` | ink 11.5% | the darkest surface |
| `card` | ink 17.5% | panels |
| `secondary` / `muted` | ink 21–23% | raised rows, inputs |
| `border` | white 9% | every hairline |
| `foreground` | 95% | primary text |
| `muted-foreground` | 70% | secondary text and meta |
| `primary` | cobalt | the primary action, selection, key figure |
| `positive` / `negative` / `warning` | green / red / amber | meaning only: change, error, stale data |

The Cardano brand blue `#0033ad` is the dark end of the accent range. Light theme tokens exist for print and screenshots; the app ships dark.

Rules: no gradients on chrome; the one allowed gradient is `.lit-ground` (black to cobalt, one hue) behind the hero plate. No glow, gradient text, or coloured shadows.

## Type

| Face | Use |
| --- | --- |
| **Chivo** (variable) | all text; it is the face Cardano's own site uses |
| **Chivo Mono** (variable) | figures in tags, labels, eyebrows, code, addresses |

Scale: hero 48–60 / 1.02, weight 500, tracking −0.03em; page title 28–36, tracking −0.02em; body 14–15; meta and tags 12 mono. Small text is never tracked tighter than 0. Two weights (400, 500); numbers use tabular figures.

## Signature details

- **Status tag** (`.tag`): mono label with a square dot, as in `NETWORK ■ PREPROD`. Dot colour follows `data-tone` (`warn`, `off`).
- **Plate frame** (`.frame`): a hairline box with cobalt corner ticks, for the hero and key panels only.
- **Plate stack** (`PlateStack`): the vault as stacked rule plates, drawn in SVG.

## Layout and spacing

4px grid. Sidebar 224, page padding 24, content capped at 1152. Cards 16–24 padding, radius 8–12 (`--radius` 0.5rem; nested radius = outer − padding). Rows 36 tall. Sections 24–32 apart.

## Motion

One easing, `cubic-bezier(0.22, 1, 0.36, 1)`; 120–180 ms for hover and press, 300–500 ms for entrances. Only colour, background, border, opacity and transform animate. Nothing loops except live indicators.

## Components

Built on shadcn with Base UI (`packages/ui`). Add components with `pnpm exec shadcn add <name>` from that package, then run Biome. Copy and labels: sentence case, no exclamation marks, no emoji, changes say what they compare to ("−4.7% vs yesterday").
