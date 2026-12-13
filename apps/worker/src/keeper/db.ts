import { type Activity, MAX_ACTIVITY, type RuleStore } from '@ch/off-chain/keeper';
import type { ArbRule } from '@ch/off-chain/keeper/plan';
import type { VaultDeployment } from '@ch/off-chain/vault';
import { z } from 'zod';

import type { VaultPlace } from '../vault/state.ts';

const Seed = z.object({ txHash: z.string(), outputIndex: z.number().int() });
const Deployment = z.object({
  settingsSeed: Seed,
  walletSeed: Seed,
  ownerKeyHash: z.string(),
  agentKeyHash: z.string(),
  rules: z.object({
    allowed: z.array(z.object({ kind: z.enum(['key', 'script']), hash: z.string() })),
    dailyLimitLovelace: z.number(),
  }),
}) satisfies z.ZodType<VaultDeployment>;
const Place = z.object({
  address: z.string(),
  scriptHash: z.string(),
  inboxAddress: z.string(),
  limitScriptHash: z.string(),
}) satisfies z.ZodType<VaultPlace>;
const Rule = z.object({
  id: z.string(),
  text: z.string(),
  enabled: z.boolean(),
  minGapBps: z.number(),
  tradeLovelace: z.number(),
  slippageBps: z.number(),
  minProfitLovelace: z.number(),
  cooldownMs: z.number(),
  lastFiredAt: z.number().optional(),
});

export interface VaultRecord {
  owner: string;
  deployment: VaultDeployment;
  place: VaultPlace;
}

/** What to record once a transaction the user was given to sign is on chain. */
export type Pending =
  | { kind: 'members'; seed: z.infer<typeof Seed> }
  | { kind: 'vault'; deployment: VaultDeployment; place: VaultPlace }
  | { kind: 'close' };

const PendingData = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('members'), seed: Seed }),
  z.object({ kind: z.literal('vault'), deployment: Deployment, place: Place }),
  z.object({ kind: z.literal('close') }),
]);

/** A published member list, ready for the vault that will use it. */
const Members = z.object({ seed: Seed, txHash: z.string(), confirmedMs: z.number() });
export type Members = z.infer<typeof Members>;

export interface PendingTx {
  txHash: string;
  owner: string;
  /** Null until it is sent. It may still have reached the chain: sending can fail after the network took it. */
  sentMs: number | null;
  data: Pending;
}

const SCHEMA = `
  create table if not exists vaults (owner text primary key, deployment text not null, place text not null);
  create table if not exists members (owner text primary key, seed text not null);
  create table if not exists pending (
    tx_hash text primary key, owner text not null, data text not null, built_ms integer not null, sent_ms integer
  );
  create table if not exists rules (
    id text primary key, owner text not null, enabled integer not null, body text not null, created_ms integer not null
  );
  create index if not exists rules_owner on rules (owner, created_ms);
  create table if not exists activity (
    id integer primary key autoincrement, owner text not null, at integer not null, kind text not null,
    message text not null, rule_id text, gap_bps integer, tx_hash text
  );
  create index if not exists activity_owner on activity (owner, id);
  create table if not exists challenges (message text primary key, owner text not null, expires_ms integer not null);
  create table if not exists sessions (token_hash text primary key, owner text not null, expires_ms integer not null);
  create table if not exists agent_tx (tx_hash text primary key, sent_ms integer not null);
`;

/** A transaction nobody signed is forgotten after this. */
const KEEP_BUILT_MS = 24 * 3_600_000;
/** Old activity is cleared every this many entries rather than on each one. */
const PRUNE_EVERY = 50;

/** Every vault the hosted keeper looks after, in the SQLite database of its Durable Object. */
export class KeeperDb {
  readonly #sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.#sql = sql;
    sql.exec(SCHEMA);
  }

  vault(owner: string): VaultRecord | null {
    return this.#vaults('where owner = ?', owner)[0] ?? null;
  }

  /** Vaults that may need the agent: with a rule switched on, or whose last trade may still pay out. */
  watched(tradedSinceMs: number): VaultRecord[] {
    return this.#vaults(
      `where owner in (select owner from rules where enabled = 1)
          or owner in (select owner from activity where kind = 'trade' and at > ?)
       order by owner`,
      tradedSinceMs,
    );
  }

  addVault({ owner, deployment, place }: VaultRecord): void {
    this.#sql.exec(
      'insert or replace into vaults (owner, deployment, place) values (?, ?, ?)',
      owner,
      JSON.stringify(deployment),
      JSON.stringify(place),
    );
    this.#sql.exec('delete from members where owner = ?', owner);
    this.#sql.exec('delete from activity where owner = ?', owner); // Of the vault this one replaces.
  }

  /** Forgets a closed vault with its rules. What the agent did stays readable until a new vault replaces it. */
  removeVault(owner: string): void {
    this.#sql.exec('delete from vaults where owner = ?', owner);
    this.#sql.exec('delete from rules where owner = ?', owner);
  }

  /** The confirmed member list a new vault will use, when the owner is half-way through creating one. */
  members(owner: string): Members | null {
    const [row] = this.#sql.exec('select seed from members where owner = ?', owner).toArray();
    if (!row) return null;
    const parsed = Members.safeParse(JSON.parse(String(row.seed)));
    return parsed.success ? parsed.data : null;
  }

  setMembers(owner: string, members: Members): void {
    this.#sql.exec('insert or replace into members (owner, seed) values (?, ?)', owner, JSON.stringify(members));
  }

  built(txHash: string, owner: string, data: Pending, nowMs: number): void {
    this.#sql.exec('delete from pending where sent_ms is null and built_ms < ?', nowMs - KEEP_BUILT_MS);
    this.#sql.exec(
      // Building twice from an unchanged wallet gives the same transaction: keep it marked if it was already sent.
      `insert into pending (tx_hash, owner, data, built_ms, sent_ms) values (?, ?, ?, ?, null)
       on conflict (tx_hash) do update set data = excluded.data, built_ms = excluded.built_ms`,
      txHash,
      owner,
      JSON.stringify(data),
      nowMs,
    );
  }

  markSent(txHash: string, sentMs: number | null): void {
    this.#sql.exec('update pending set sent_ms = ? where tx_hash = ?', sentMs, txHash);
  }

  isSent(txHash: string): boolean {
    return this.#pending('where tx_hash = ? and sent_ms is not null', txHash).length > 0;
  }

  sent(owner: string): PendingTx[] {
    return this.#pending('where sent_ms is not null and owner = ?', owner);
  }

  allSent(): PendingTx[] {
    return this.#pending('where sent_ms is not null');
  }

  /** Everything an owner was given to sign since then, sent or not. */
  given(owner: string, sinceMs: number): PendingTx[] {
    return this.#pending('where owner = ? and (sent_ms is not null or built_ms >= ?)', owner, sinceMs);
  }

  forget(txHash: string): void {
    this.#sql.exec('delete from pending where tx_hash = ?', txHash);
  }

  addChallenge(message: string, owner: string, expiresMs: number, nowMs: number): void {
    this.#sql.exec('delete from challenges where expires_ms < ?', nowMs);
    this.#sql.exec('insert into challenges (message, owner, expires_ms) values (?, ?, ?)', message, owner, expiresMs);
  }

  /** Uses up a challenge: true once, for the wallet it was made for, before it expires. */
  takeChallenge(message: string, owner: string, nowMs: number): boolean {
    const rows = this.#sql
      .exec('delete from challenges where message = ? and owner = ? returning expires_ms', message, owner)
      .toArray();
    return rows.some((row) => Number(row.expires_ms) >= nowMs);
  }

  addSession(tokenHash: string, owner: string, expiresMs: number, nowMs: number): void {
    this.#sql.exec('delete from sessions where expires_ms < ?', nowMs);
    this.#sql.exec(
      'insert into sessions (token_hash, owner, expires_ms) values (?, ?, ?)',
      tokenHash,
      owner,
      expiresMs,
    );
  }

  hasSession(tokenHash: string, owner: string, nowMs: number): boolean {
    const rows = this.#sql.exec(
      'select 1 from sessions where token_hash = ? and owner = ? and expires_ms >= ?',
      tokenHash,
      owner,
      nowMs,
    );
    return rows.toArray().length > 0;
  }

  /** The agent's own latest transaction, until it is known to have landed or lapsed. */
  agentTx(): { txHash: string; sentMs: number } | null {
    const [row] = this.#sql.exec('select * from agent_tx limit 1').toArray();
    return row ? { txHash: String(row.tx_hash), sentMs: Number(row.sent_ms) } : null;
  }

  setAgentTx(tx: { txHash: string; sentMs: number } | null): void {
    this.#sql.exec('delete from agent_tx');
    if (tx) this.#sql.exec('insert into agent_tx (tx_hash, sent_ms) values (?, ?)', tx.txHash, tx.sentMs);
  }

  addRule(owner: string, rule: ArbRule, nowMs: number): void {
    this.#sql.exec(
      'insert into rules (id, owner, enabled, body, created_ms) values (?, ?, ?, ?, ?)',
      rule.id,
      owner,
      rule.enabled ? 1 : 0,
      JSON.stringify(rule),
      nowMs,
    );
  }

  setRuleEnabled(owner: string, id: string, enabled: boolean): boolean {
    const rows = this.#sql.exec(
      `update rules set enabled = ?1, body = json_set(body, '$.enabled', json(?2)) where id = ?3 and owner = ?4
       returning id`,
      enabled ? 1 : 0,
      String(enabled),
      id,
      owner,
    );
    return rows.toArray().length > 0;
  }

  removeRule(owner: string, id: string): boolean {
    return this.#sql.exec('delete from rules where id = ? and owner = ? returning id', id, owner).toArray().length > 0;
  }

  /** One owner's rules and activity, in the shape the keeper works with. */
  rulesOf(owner: string): RuleStore {
    const sql = this.#sql;
    return {
      get rules(): ArbRule[] {
        return sql
          .exec('select body from rules where owner = ? order by created_ms, id', owner)
          .toArray()
          .map((row) => {
            const { lastFiredAt, ...rule } = Rule.parse(JSON.parse(String(row.body)));
            return lastFiredAt === undefined ? rule : { ...rule, lastFiredAt };
          });
      },
      activity(limit = 100) {
        return sql
          .exec('select * from activity where owner = ? order by id desc limit ?', owner, limit)
          .toArray()
          .map((row) => ({
            at: Number(row.at),
            kind: ActivityKind.parse(row.kind),
            message: String(row.message),
            ...(row.rule_id === null ? {} : { ruleId: String(row.rule_id) }),
            ...(row.gap_bps === null ? {} : { gapBps: Number(row.gap_bps) }),
            ...(row.tx_hash === null ? {} : { txHash: String(row.tx_hash) }),
          }));
      },
      // The keeper saves a rule only to note when it last fired, and holds its copy for as long as a trade takes to
      // build. Writing just that keeps a rule its owner switched off or deleted meanwhile that way.
      upsertRule({ id, lastFiredAt }) {
        if (lastFiredAt === undefined) return;
        sql.exec(
          "update rules set body = json_set(body, '$.lastFiredAt', ?) where id = ? and owner = ?",
          lastFiredAt,
          id,
          owner,
        );
      },
      log(entry: Activity) {
        const { id } = sql
          .exec(
            `insert into activity (owner, at, kind, message, rule_id, gap_bps, tx_hash)
             values (?, ?, ?, ?, ?, ?, ?) returning id`,
            owner,
            entry.at,
            entry.kind,
            entry.message,
            entry.ruleId ?? null,
            entry.gapBps ?? null,
            entry.txHash ?? null,
          )
          .one();
        if (Number(id) % PRUNE_EVERY !== 0) return;
        sql.exec(
          `delete from activity where owner = ?1
             and id < (select min(id) from (select id from activity where owner = ?1 order by id desc limit ?2))`,
          owner,
          MAX_ACTIVITY,
        );
      },
    };
  }

  #pending(where: string, ...bindings: (string | number)[]): PendingTx[] {
    return this.#sql
      .exec(`select tx_hash, owner, sent_ms, data from pending ${where}`, ...bindings)
      .toArray()
      .map((row) => ({
        txHash: String(row.tx_hash),
        owner: String(row.owner),
        sentMs: row.sent_ms === null ? null : Number(row.sent_ms),
        data: PendingData.parse(JSON.parse(String(row.data))),
      }));
  }

  #vaults(where: string, ...bindings: (string | number)[]): VaultRecord[] {
    return this.#sql
      .exec(`select owner, deployment, place from vaults ${where}`, ...bindings)
      .toArray()
      .map((row) => ({
        owner: String(row.owner),
        deployment: Deployment.parse(JSON.parse(String(row.deployment))),
        place: Place.parse(JSON.parse(String(row.place))),
      }));
  }
}

const ActivityKind = z.enum(['check', 'trade', 'sweep', 'error']);
