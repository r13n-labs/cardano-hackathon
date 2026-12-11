import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const;

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    /** Enqueueing the same kind and key twice yields the first job. */
    dedupeKey: text('dedupe_key').notNull(),
    payload: text('payload').notNull(),
    status: text('status', { enum: JOB_STATUSES }).notNull(),
    runAfterMs: integer('run_after_ms').notNull(),
    /** Incremented by every claim; the fence that makes a stale claimant's writes no-ops. */
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    leaseOwner: text('lease_owner'),
    leaseExpiresMs: integer('lease_expires_ms'),
    lastError: text('last_error'),
    createdMs: integer('created_ms').notNull(),
    updatedMs: integer('updated_ms').notNull(),
  },
  (table) => [
    uniqueIndex('jobs_kind_dedupe_key').on(table.kind, table.dedupeKey),
    index('jobs_status_run_after').on(table.status, table.runAfterMs),
  ],
);

export const outbox = sqliteTable(
  'outbox',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id').notNull(),
    attempt: integer('attempt').notNull(),
    topic: text('topic').notNull(),
    payload: text('payload').notNull(),
    createdMs: integer('created_ms').notNull(),
    deliveredMs: integer('delivered_ms'),
  },
  // One message per job attempt, so a retried completion can never publish twice.
  (table) => [uniqueIndex('outbox_job_attempt').on(table.jobId, table.attempt)],
);
