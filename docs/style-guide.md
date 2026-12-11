# Style guide

The look is a drafting table. Paper panels lie on a charcoal frame, everything is set in ink-black mono type, and one orange signal colour marks what matters. The frame and sidebar are the dark instrument; the work happens on paper. Each screen keeps its colour and motion for one moment (the vault drawing on the overview), and the chrome around it stays quiet.

## Principles

1. **Paper for work, frame for navigation.** Content always sits on paper (`background`, `card`). Only the sidebar and the frame are dark.
2. **One signal.** Orange (`primary`) fills the primary action, the active nav item, the leading bar in a ranking and the agent in the drawing. Nothing else is orange.
3. **Ink, not colour, carries data.** Lines, bars and tables are ink and khaki. Green and red mean only up and down; amber means stale data.
4. **Show the real thing.** Protocols show their own logos; every figure says where it came from and how old it is; the drawing shows the vault's actual rules.

## Colour

Tokens are CSS variables in `packages/ui/src/styles/globals.css`, exposed to Tailwind (`bg-card`, `text-muted-foreground`, `text-link`, `bg-frame`).

| Token | Value | Use |
| --- | --- | --- |
| `frame` | `#131312` | page frame behind the panels |
| `sidebar` | `#1e1e1c` | navigation panel |
| `background` | `#ebe7dd` | the paper panel |
| `card` | `#f5f2ea` | raised paper: cards, inputs, buttons |
| `secondary` | `#e2ddd0` | pressed paper: hover rows, bar tracks |
| `khaki` | `#c9bea3` | mid tone in charts and the drawing |
| `foreground` | `#1b1a17` | ink: text, lines, bars |
| `muted-foreground` | `#66625a` | secondary text and labels |
| `border` | ink at 10% | every hairline |
| `primary` | `#ff6a13` | signal fill; text on it is ink |
| `link` | `#b23f06` | orange as text on paper (passes 4.5:1) |
| `positive`, `negative` | `#136c34`, `#b42318` | change up, change down |
| `warning`, `warning-dot` | `#8a5a00`, `#f0a020` | stale data |

Every text colour reaches 4.5:1 on the paper it sits on. Signal orange is never used for text on paper; use `link`. No gradients, glows or coloured shadows.

## Type

| Face | Use |
| --- | --- |
| **Chivo Mono** (variable) | all interface text, tables and figures. It is the mono cut of Chivo, the face cardano.org is set in |
| **Jersey 10** | the wordmark only |

Scale: hero 32–40 / 1.08, weight 500, tracking −0.035em; page title 28–32; card titles 15; body 14; labels and meta 12–13; drawing callouts 11 uppercase. Figures use tabular and slashed-zero glyphs. Small text is never tracked tighter than 0.

## Layout and spacing

4px grid. The frame has 8px padding and 8px gaps between the sidebar (240) and the paper panel. The panel header is 64px with a hairline under it, and content is capped at 1200 with 32px side padding. Cards have a 16px radius and 20px padding; controls and buttons 10px; tags and chips 6px. Navigation rows are 44px tall.

## Signature details

- **Status tag** (`.tag`): a small paper chip with a square dot, as on an instrument panel (`Preprod`, `Stale · 6 h ago`). `data-tone` sets the dot: `warn` or `signal`.
- **Drafting paper** (`.paper-grid`): a faint 24px grid, used only behind the drawing.
- **Readout strip**: the overview's key figures share one panel split by hairlines, not separate cards.
- **Share bars**: 4px ink bars on a paper track; the leading row is orange.

## The vault drawing (WebGL)

`apps/web/src/components/vault-scene.tsx` renders the overview's one moment: a coin (the vault's funds) inside three rule rings, with the agent orbiting between them. It is raymarched in a WebGL2 fragment shader and shaded with an 8×8 ordered dither in three inks (ink, khaki, paper), at 2 CSS pixels per rendered pixel, so it reads as print. Mono callouts follow the rings through leader lines. When the agent reaches the outer ring (the daily limit), that ring and its callout turn orange.

It pauses when off screen or in a hidden tab, and has a pause button. It starts paused under `prefers-reduced-motion`, and falls back to a still SVG without WebGL2. Keep it to one WebGL context per page.

## Motion

One easing, `cubic-bezier(0.22, 1, 0.36, 1)` (`--ease`). Buttons lift 1px on hover and press to 0.98 (150ms). Rows change colour on hover. Each page enters once with a 10px rise, in up to three steps (`.enter`, `.enter-2`, `.enter-3`). Only transform, opacity and colours animate. Spinners appear only while a request is running.

## Components and copy

Form controls never use the browser's native widgets, which the OS draws in its own style:

- **Choices:** use `Dropdown` (`@ch/ui/components/dropdown`) instead of `<select>`. It's a paper menu that opens below its trigger, with an optional muted detail per row (a count) and an orange check on the selected row. A `null` option is the "All …" choice, and `prefix` labels the trigger ("Sort").
- **On/off filters:** use `ToggleChip` instead of a checkbox. It's a control-sized chip whose square fills orange when on.
- **Wallets:** the connect panel lists the wallets found in `window.cardano` first, with their own icons. Known wallets that aren't installed link to their official sites, with logos served from `apps/web/public/wallets` (the registry is `apps/web/src/lib/wallets.ts`).

The components are shadcn on Base UI in `packages/ui`. Add one with `pnpm exec shadcn add <name>` in that package, then restyle it with the tokens above. Copy is in sentence case with no exclamation marks or emoji. Changes say what they compare to ("−4.67% vs yesterday"), and short labels end without a full stop.
