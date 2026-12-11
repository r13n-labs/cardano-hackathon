import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { useState } from 'react';

import { changeTone, formatPct } from '../lib/format.ts';

/** A protocol's own logo (from DefiLlama) and name, linking to its research page. */
export function ProtocolName({ slug, name, logoUrl }: { slug: string; name: string; logoUrl: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <Link
      to="/research/$slug"
      params={{ slug }}
      className="group/name inline-flex items-center gap-3 font-medium text-foreground"
    >
      {logoUrl && !broken ? (
        <img
          src={logoUrl}
          alt=""
          width={24}
          height={24}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="size-6 shrink-0 rounded-md bg-secondary object-cover ring-1 ring-border"
        />
      ) : (
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-secondary text-[10px] text-muted-foreground ring-1 ring-border">
          {name.slice(0, 2).toUpperCase()}
        </span>
      )}
      <span className="underline-offset-4 decoration-foreground/30 group-hover/name:underline">{name}</span>
    </Link>
  );
}

/** A signed percentage change, coloured only by its direction. */
export function Change({ value }: { value: number | null }) {
  return <span className={cn('tabular-nums', changeTone(value))}>{formatPct(value)}</span>;
}

/** A thin share bar: the leading row carries the signal colour, the rest stay in ink. */
export function ShareBar({ share, lead = false }: { share: number; lead?: boolean }) {
  return (
    <span className="flex h-1 w-full min-w-16 overflow-hidden rounded-full bg-secondary">
      <span
        className={cn('h-full rounded-full', lead ? 'bg-primary' : 'bg-foreground/70')}
        style={{ width: `${Math.max(1, Math.min(100, share))}%` }}
      />
    </span>
  );
}

export function CategoryChip({ category }: { category: string | null }) {
  if (!category) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex h-6 items-center rounded-md border bg-background/60 px-2 text-xs text-muted-foreground">
      {category}
    </span>
  );
}
