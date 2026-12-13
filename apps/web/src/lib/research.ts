import type { ProtocolRow } from '@ch/data/defillama';

export function categoryLabel(category: string) {
  return category === 'Dexs' ? 'DEXs' : category;
}

export type SortKey = 'name' | 'cardanoTvlUsd' | 'change1dPct' | 'change7dPct';

export interface ResearchSearch {
  q?: string;
  category?: string;
  sort?: SortKey;
  asc?: boolean;
}

/** Keep the same filters when opening a protocol, sharing a result or returning to the list. */
export function parseResearchSearch({ q, category, sort, asc }: Record<string, unknown>): ResearchSearch {
  return {
    ...(typeof q === 'string' && q ? { q } : {}),
    ...(typeof category === 'string' && category ? { category } : {}),
    ...(sort === 'name' || sort === 'change1dPct' || sort === 'change7dPct' ? { sort } : {}),
    ...(asc === true ? { asc } : {}),
  };
}

/** The chain's daily total is a separate dataset. Shares use the same protocol snapshot on both pages. */
export function trackedTvl(rows: readonly Pick<ProtocolRow, 'cardanoTvlUsd'>[]) {
  return rows.reduce((sum, row) => sum + (row.cardanoTvlUsd ?? 0), 0);
}

export function matchingProtocols(rows: readonly ProtocolRow[], search: ResearchSearch) {
  const { q, category, sort = 'cardanoTvlUsd', asc } = search;
  const needle = q?.trim().toLowerCase();
  const direction = asc ? 1 : -1;
  return rows
    .filter((row) => {
      if (category && (row.category ?? 'Uncategorized') !== category) return false;
      return !needle || [row.name, row.symbol, row.slug].some((text) => text?.toLowerCase().includes(needle));
    })
    .sort((a, b) => {
      if (sort === 'name') return direction * a.name.localeCompare(b.name);
      // Missing values belong after all known values, including zero, in either direction.
      const left = a[sort];
      const right = b[sort];
      if (left === null) return right === null ? 0 : 1;
      if (right === null) return -1;
      return direction * (left - right);
    });
}
