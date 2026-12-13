import { and, asc, eq, inArray, isNotNull, lt, lte, or, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';

import { jobs, outbox } from './schema.ts';

/** A Drizzle D1 database, as returned by `drizzle(env.DB)`, with its underlying D1 client. */
export type Db = DrizzleD1Database<Record<string, unknown>> & { $client: D1Database };

export interface EnqueueInput {
  kind: string;
  payload: unknown;
  /** Defaults to a fresh id, so the job is never deduplicated. */
  dedupeKey?: string;
  runAfterMs?: number;
  maxAttempts?: number;
}

/** Proof of a claim. Every write after the claim is fenced on the job id, the attempt number and the owner. */
export interface Lease {
  jobId: string;
  kind: string;
  payload: unknown;
  attempt: number;
  maxAttempts: number;
  owner: string;
  expiresMs: number;
}

export interface OutboxMessage {
  topic: string;
  payload: unknown;
}

/** The lease was lost: it expired and another claimant took the job, or the job already finished. */
export class Superseded extends Error {
  override name = 'Superseded';
}

const DEFAULT_MAX_ATTEMPTS = 5;
const CLAIM_CANDIDATES = 5;

export async function enqueue(db: Db, input: EnqueueInput, nowMs: number): Promise<{ id: string; created: boolean }> {
  const id = crypto.randomUUID();
  const dedupeKey = input.dedupeKey ?? id;
  const inserted = await db
    .insert(jobs)
    .values({
      id,
      kind: input.kind,
      dedupeKey,
      payload: JSON.stringify(input.payload ?? null),
      status: 'queued',
      runAfterMs: input.runAfterMs ?? nowMs,
      maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      createdMs: nowMs,
      updatedMs: nowMs,
    })
    .onConflictDoNothing({ target: [jobs.kind, jobs.dedupeKey] })
    .returning({ id: jobs.id });
  if (inserted[0]) return { id: inserted[0].id, created: true };
  const [existing] = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.kind, input.kind), eq(jobs.dedupeKey, dedupeKey)));
  if (!existing) throw new Error('A conflicting job vanished between insert and read.');
  return { id: existing.id, created: false };
}

/**
 * Claims one due job: a queued job whose time has come, or a running job whose lease expired. Concurrent claimers
 * race on a conditional update fenced by the attempt number, so each attempt has exactly one owner.
 */
export async function claim(
  db: Db,
  options: { owner: string; leaseMs: number; nowMs: number; kinds?: readonly string[] },
): Promise<Lease | null> {
  const { owner, leaseMs, nowMs } = options;
  const due = or(
    and(eq(jobs.status, 'queued'), lte(jobs.runAfterMs, nowMs)),
    and(eq(jobs.status, 'running'), isNotNull(jobs.leaseExpiresMs), lt(jobs.leaseExpiresMs, nowMs)),
  );
  const kindFilter = options.kinds?.length
    ? sql`${jobs.kind} in (${sql.join(
        options.kinds.map((kind) => sql`${kind}`),
        sql`, `,
      )})`
    : undefined;
  const candidates = await db
    .select({ id: jobs.id, attempts: jobs.attempts })
    .from(jobs)
    .where(kindFilter ? and(due, kindFilter) : due)
    .orderBy(asc(jobs.runAfterMs))
    .limit(CLAIM_CANDIDATES);
  for (const candidate of candidates) {
    const expiresMs = nowMs + leaseMs;
    const [claimed] = await db
      .update(jobs)
      .set({
        status: 'running',
        attempts: candidate.attempts + 1,
        leaseOwner: owner,
        leaseExpiresMs: expiresMs,
        updatedMs: nowMs,
      })
      .where(and(eq(jobs.id, candidate.id), eq(jobs.attempts, candidate.attempts), due))
      .returning();
    if (!claimed) continue;
    return {
      jobId: claimed.id,
      kind: claimed.kind,
      payload: JSON.parse(claimed.payload),
      attempt: claimed.attempts,
      maxAttempts: claimed.maxAttempts,
      owner,
      expiresMs,
    };
  }
  return null;
}

/** Extends a held lease. Throws Superseded when the lease was lost. */
export async function renew(db: Db, lease: Lease, leaseMs: number, nowMs: number): Promise<Lease> {
  const expiresMs = nowMs + leaseMs;
  const rows = await db
    .update(jobs)
    .set({ leaseExpiresMs: expiresMs, updatedMs: nowMs })
    .where(held(lease))
    .returning({ id: jobs.id });
  if (rows.length === 0) throw new Superseded(`Lease on job ${lease.jobId} was lost.`);
  return { ...lease, expiresMs };
}

/**
 * Marks the job done and, optionally, publishes one outbox message in the same atomic batch. The message is
 * inserted only while the lease is still held, so a superseded claimant publishes nothing.
 */
export async function complete(db: Db, lease: Lease, nowMs: number, message?: OutboxMessage): Promise<void> {
  if (!message) {
    const rows = await db
      .update(jobs)
      .set({ status: 'done', leaseOwner: null, leaseExpiresMs: null, lastError: null, updatedMs: nowMs })
      .where(held(lease))
      .returning({ id: jobs.id });
    if (rows.length === 0) throw new Superseded(`Lease on job ${lease.jobId} was lost.`);
    return;
  }
  // Two statements in one D1 batch, which runs as a single transaction. The insert is guarded by the same lease
  // check as the update, so either both happen or neither does.
  const client = db.$client;
  const publish = client
    .prepare(
      `insert into outbox (id, job_id, attempt, topic, payload, created_ms)
       select ?, ?, ?, ?, ?, ?
       where exists (
         select 1 from jobs where id = ? and attempts = ? and lease_owner = ? and status = 'running'
       )`,
    )
    .bind(
      crypto.randomUUID(),
      lease.jobId,
      lease.attempt,
      message.topic,
      JSON.stringify(message.payload ?? null),
      nowMs,
      lease.jobId,
      lease.attempt,
      lease.owner,
    );
  const finish = client
    .prepare(
      `update jobs set status = 'done', lease_owner = null, lease_expires_ms = null, last_error = null,
         updated_ms = ?
       where id = ? and attempts = ? and lease_owner = ? and status = 'running'`,
    )
    .bind(nowMs, lease.jobId, lease.attempt, lease.owner);
  const [, finished] = await client.batch([publish, finish]);
  if (!finished || finished.meta.changes === 0) throw new Superseded(`Lease on job ${lease.jobId} was lost.`);
}

/**
 * Records a failed attempt. The job is queued again after an exponential backoff, or marked failed once it has
 * used every attempt.
 */
export async function fail(db: Db, lease: Lease, error: string, nowMs: number, retryDelayMs: number): Promise<void> {
  const exhausted = lease.attempt >= lease.maxAttempts;
  const rows = await db
    .update(jobs)
    .set({
      status: exhausted ? 'failed' : 'queued',
      runAfterMs: exhausted ? nowMs : nowMs + retryDelayMs * 2 ** (lease.attempt - 1),
      leaseOwner: null,
      leaseExpiresMs: null,
      lastError: error.slice(0, 1_000),
      updatedMs: nowMs,
    })
    .where(held(lease))
    .returning({ id: jobs.id });
  if (rows.length === 0) throw new Superseded(`Lease on job ${lease.jobId} was lost.`);
}

/** Gives a job back without counting the attempt as a failure, e.g. when shutting down mid-run. */
export async function release(db: Db, lease: Lease, nowMs: number): Promise<void> {
  const rows = await db
    .update(jobs)
    .set({ status: 'queued', attempts: lease.attempt - 1, leaseOwner: null, leaseExpiresMs: null, updatedMs: nowMs })
    .where(held(lease))
    .returning({ id: jobs.id });
  if (rows.length === 0) throw new Superseded(`Lease on job ${lease.jobId} was lost.`);
}

/** Forgets finished jobs and their messages from before `beforeMs`. Keep it well past any dedupe key still in use. */
export async function prune(db: Db, beforeMs: number): Promise<void> {
  await db.delete(outbox).where(lt(outbox.createdMs, beforeMs));
  await db.delete(jobs).where(and(inArray(jobs.status, ['done', 'failed']), lt(jobs.updatedMs, beforeMs)));
}

function held(lease: Lease) {
  return and(
    eq(jobs.id, lease.jobId),
    eq(jobs.attempts, lease.attempt),
    eq(jobs.leaseOwner, lease.owner),
    eq(jobs.status, 'running'),
  );
}
