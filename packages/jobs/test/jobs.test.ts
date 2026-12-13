import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';

import { claim, complete, enqueue, fail, type Lease, prune, release, renew, Superseded } from '../src/jobs.ts';
import { jobs, outbox } from '../src/schema.ts';

const LEASE_MS = 30_000;
const db = drizzle(env.DB);

beforeEach(async () => {
  await db.delete(outbox);
  await db.delete(jobs);
});

async function claimed(owner: string, nowMs: number): Promise<Lease> {
  const lease = await claim(db, { owner, leaseMs: LEASE_MS, nowMs });
  if (!lease) throw new Error('expected a job to claim');
  return lease;
}

describe('enqueue', () => {
  it('returns the first job for a repeated dedupe key', async () => {
    const first = await enqueue(db, { kind: 'ingest', payload: { dataset: 'protocols' }, dedupeKey: 'w1' }, 1_000);
    const second = await enqueue(db, { kind: 'ingest', payload: { dataset: 'protocols' }, dedupeKey: 'w1' }, 2_000);
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
    expect(await db.select().from(jobs)).toHaveLength(1);
  });
});

describe('claim', () => {
  it('takes a due job and leaves future jobs alone', async () => {
    await enqueue(db, { kind: 'ingest', payload: { dataset: 'protocols' } }, 1_000);
    await enqueue(db, { kind: 'ingest', payload: { dataset: 'later' }, runAfterMs: 9_000 }, 1_000);
    const lease = await claimed('a', 2_000);
    expect(lease).toMatchObject({ kind: 'ingest', payload: { dataset: 'protocols' }, attempt: 1, owner: 'a' });
    expect(await claim(db, { owner: 'b', leaseMs: LEASE_MS, nowMs: 2_000 })).toBeNull();
  });

  it('filters by kind', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    expect(await claim(db, { owner: 'a', leaseMs: LEASE_MS, nowMs: 2_000, kinds: ['reconcile'] })).toBeNull();
    expect(await claim(db, { owner: 'a', leaseMs: LEASE_MS, nowMs: 2_000, kinds: ['ingest'] })).not.toBeNull();
  });

  it('gives one job to exactly one of several concurrent claimers', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    const leases = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((owner) => claim(db, { owner, leaseMs: LEASE_MS, nowMs: 2_000 })),
    );
    expect(leases.filter(Boolean)).toHaveLength(1);
  });

  it('recovers a job whose lease expired, fencing out the old owner', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    const stale = await claimed('a', 2_000);
    const fresh = await claimed('b', 2_000 + LEASE_MS + 1);
    expect(fresh.attempt).toBe(2);
    await expect(complete(db, stale, 40_000)).rejects.toBeInstanceOf(Superseded);
    await expect(renew(db, stale, LEASE_MS, 40_000)).rejects.toBeInstanceOf(Superseded);
    await complete(db, fresh, 40_000);
    const [row] = await db.select().from(jobs);
    expect(row).toMatchObject({ status: 'done', attempts: 2, leaseOwner: null });
  });
});

describe('complete', () => {
  it('publishes one outbox message with the completion', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    const lease = await claimed('a', 2_000);
    await complete(db, lease, 3_000, { topic: 'research.updated', payload: { dataset: 'protocols' } });
    const messages = await db.select().from(outbox);
    expect(messages).toEqual([expect.objectContaining({ topic: 'research.updated', attempt: 1 })]);
  });

  it('publishes nothing when the lease was lost', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    const stale = await claimed('a', 2_000);
    await claimed('b', 2_000 + LEASE_MS + 1);
    await expect(complete(db, stale, 40_000, { topic: 'research.updated', payload: {} })).rejects.toBeInstanceOf(
      Superseded,
    );
    expect(await db.select().from(outbox)).toHaveLength(0);
  });
});

describe('fail and release', () => {
  it('backs off exponentially, then gives up after the last attempt', async () => {
    await enqueue(db, { kind: 'ingest', payload: {}, maxAttempts: 2 }, 1_000);
    const first = await claimed('a', 2_000);
    await fail(db, first, 'provider timed out', 2_000, 1_000);
    expect(await claim(db, { owner: 'a', leaseMs: LEASE_MS, nowMs: 2_500 })).toBeNull();
    const second = await claimed('a', 3_000);
    await fail(db, second, 'provider timed out', 3_000, 1_000);
    const [row] = await db.select().from(jobs);
    expect(row).toMatchObject({ status: 'failed', attempts: 2, lastError: 'provider timed out' });
    expect(await claim(db, { owner: 'a', leaseMs: LEASE_MS, nowMs: 99_000 })).toBeNull();
  });

  it('gives a job back without spending an attempt', async () => {
    await enqueue(db, { kind: 'ingest', payload: {} }, 1_000);
    await release(db, await claimed('a', 2_000), 2_000);
    expect((await claimed('b', 2_000)).attempt).toBe(1);
  });
});

describe('prune', () => {
  it('forgets old finished jobs and keeps waiting and recent ones', async () => {
    await enqueue(db, { kind: 'ingest', payload: 1, dedupeKey: 'old' }, 1_000);
    await complete(db, await claimed('a', 1_000), 2_000, { topic: 'done', payload: null });
    await enqueue(db, { kind: 'ingest', payload: 2, dedupeKey: 'waiting' }, 1_000);
    await enqueue(db, { kind: 'ingest', payload: 3, dedupeKey: 'recent' }, 50_000);
    await complete(db, await claimed('b', 1_500), 60_000);
    await prune(db, 10_000);
    expect((await db.select().from(jobs)).map((job) => job.dedupeKey).sort()).toEqual(['recent', 'waiting']);
    expect(await db.select().from(outbox)).toHaveLength(0);
  });
});
