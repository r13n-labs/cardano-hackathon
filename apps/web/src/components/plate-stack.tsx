// The overview's one bright element: the vault drawn as a stack of rule plates. Every plate is a rule the
// chain enforces on the agent, so the picture is the product's idea, not decoration.
const PLATES = [
  { label: 'Allowed venues', y: 64 },
  { label: 'Daily limit', y: 128 },
  { label: 'Fee cap', y: 192 },
  { label: 'Token list', y: 256 },
] as const;

const WIDTH = 150;
const HALF_HEIGHT = 56;
const THICKNESS = 12;
const CENTER_X = 260;

function rhombus(cy: number): string {
  return `${CENTER_X},${cy - HALF_HEIGHT} ${CENTER_X + WIDTH},${cy} ${CENTER_X},${cy + HALF_HEIGHT} ${CENTER_X - WIDTH},${cy}`;
}

export function PlateStack({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 520 350" role="img" aria-label="A vault drawn as four stacked rule plates" className={className}>
      <defs>
        <linearGradient id="plate-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="oklch(0.62 0.22 264)" stopOpacity="0.55" />
          <stop offset="1" stopColor="oklch(0.45 0.2 264)" stopOpacity="0.35" />
        </linearGradient>
        <linearGradient id="plate-side" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="oklch(0.5 0.22 264)" stopOpacity="0.5" />
          <stop offset="1" stopColor="oklch(0.3 0.12 264)" stopOpacity="0.4" />
        </linearGradient>
      </defs>
      {/* Hairline guides: the measuring frame the plates sit in. */}
      <path d={`M${CENTER_X},20 L${CENTER_X},330`} stroke="oklch(1 0 0 / 14%)" strokeDasharray="3 5" fill="none" />
      {[...PLATES].reverse().map((plate, index) => (
        <g key={plate.label} transform={`translate(0 ${index === 0 ? 0 : 0})`}>
          <polygon
            points={`${CENTER_X - WIDTH},${plate.y} ${CENTER_X},${plate.y + HALF_HEIGHT} ${CENTER_X},${plate.y + HALF_HEIGHT + THICKNESS} ${CENTER_X - WIDTH},${plate.y + THICKNESS}`}
            fill="url(#plate-side)"
          />
          <polygon
            points={`${CENTER_X + WIDTH},${plate.y} ${CENTER_X},${plate.y + HALF_HEIGHT} ${CENTER_X},${plate.y + HALF_HEIGHT + THICKNESS} ${CENTER_X + WIDTH},${plate.y + THICKNESS}`}
            fill="url(#plate-side)"
            opacity="0.75"
          />
          <polygon
            points={rhombus(plate.y)}
            fill="url(#plate-top)"
            stroke="oklch(0.85 0.1 250 / 70%)"
            strokeWidth="1"
          />
          <text
            x={CENTER_X + WIDTH + 14}
            y={plate.y + 4}
            fontFamily="var(--font-mono)"
            fontSize="11"
            fill="oklch(0.85 0.05 255)"
            letterSpacing="0.02em"
          >
            {plate.label}
          </text>
          <line
            x1={CENTER_X + WIDTH * 0.6}
            y1={plate.y + HALF_HEIGHT * 0.4}
            x2={CENTER_X + WIDTH + 8}
            y2={plate.y}
            stroke="oklch(1 0 0 / 30%)"
            strokeWidth="1"
          />
        </g>
      ))}
      {/* The agent's key sits on top: allowed to move only through the plates below it. */}
      <circle cx={CENTER_X} cy={36} r="4" fill="oklch(0.95 0.05 250)" />
      <circle cx={CENTER_X} cy={36} r="10" fill="none" stroke="oklch(0.85 0.1 250 / 50%)" />
    </svg>
  );
}
