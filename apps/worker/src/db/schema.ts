import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const RESEARCH_DATASETS = ['protocols', 'chain_tvl', 'yields', 'ada_usd_candles', 'lending'] as const;

/** Validated provider snapshots, kept with their provenance. The newest row per dataset is served. */
export const dataSnapshots = sqliteTable(
  'data_snapshots',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    dataset: text('dataset', { enum: RESEARCH_DATASETS }).notNull(),
    fetchedMs: integer('fetched_ms').notNull(),
    asOf: text('as_of'),
    rowCount: integer('row_count').notNull(),
    dropped: integer('dropped').notNull(),
    /** The parsed snapshot as JSON: source plus rows. */
    body: text('body').notNull(),
  },
  (table) => [index('data_snapshots_dataset_fetched').on(table.dataset, table.fetchedMs)],
);
