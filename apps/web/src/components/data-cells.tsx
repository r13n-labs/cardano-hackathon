import { Table, TableCell } from '@ch/ui/components/table';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { type ReactNode, useState } from 'react';

import { changeTone, formatPct } from '../lib/format.ts';
import { categoryLabel, type ResearchSearch } from '../lib/research.ts';

/** The link covers its positioned table row, with one keyboard stop and native open-in-new-tab support. */
export function ProtocolName({
  slug,
  name,
  logoUrl,
  search = {},
}: {
  slug: string;
  name: string;
  logoUrl: string | null;
  search?: ResearchSearch;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <Link
      to="/research/$slug"
      params={{ slug }}
      search={search}
      className="group/name inline-flex items-center gap-2 py-1 font-medium whitespace-normal wrap-anywhere text-foreground after:absolute after:inset-0 hover:text-link focus-visible:text-link sm:gap-3"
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
          className="hidden size-6 shrink-0 rounded-md bg-secondary object-cover ring-1 ring-border sm:block"
        />
      ) : (
        <span
          aria-hidden="true"
          className="hidden size-6 shrink-0 place-items-center rounded-md bg-secondary text-[10px] text-muted-foreground ring-1 ring-border sm:grid"
        >
          {name.slice(0, 2).toUpperCase()}
        </span>
      )}
      <span className="underline-offset-4 decoration-foreground/30 group-hover/name:underline group-focus-visible/name:underline max-sm:wrap-anywhere">
        {name}
      </span>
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
        className={cn('h-full rounded-full', share > 0 && 'min-w-px', lead ? 'bg-primary' : 'bg-foreground/70')}
        style={{ width: `${Math.max(0, Math.min(100, share))}%` }}
      />
    </span>
  );
}

export function CategoryChip({ category }: { category: string | null }) {
  if (!category) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex h-6 items-center rounded-md border bg-background/60 px-2 text-xs text-muted-foreground">
      {categoryLabel(category)}
    </span>
  );
}

/** On small screens, put the secondary metrics under each market, keeping the main rates in view. */
export function MarketTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Table
      aria-label={label}
      className={cn(
        'lg:[&_td:first-child]:pl-5 lg:[&_td:last-child]:pr-5 lg:[&_th:first-child]:pl-5 lg:[&_th:last-child]:pr-5',
        'max-lg:block max-lg:[&_thead]:block max-lg:[&_tbody]:block max-lg:[&_tr]:grid max-lg:[&_tr]:grid-cols-[minmax(0,1fr)_5rem_5rem]',
        'max-lg:[&_tr]:items-center max-lg:[&_tr]:gap-y-2 max-lg:[&_tr]:p-3 max-lg:[&_td]:h-auto max-lg:[&_td]:px-0 max-lg:[&_th]:h-auto max-lg:[&_th]:px-0',
        'max-lg:[&_th:nth-child(n+4)]:hidden',
      )}
    >
      {children}
    </Table>
  );
}

export function MarketDetail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TableCell className="text-right text-muted-foreground max-lg:text-xs max-lg:[&:nth-child(4)]:text-left">
      <span className="block lg:hidden">{label}</span>
      {children}
    </TableCell>
  );
}
