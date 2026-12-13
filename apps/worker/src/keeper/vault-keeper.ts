import { DurableObject } from 'cloudflare:workers';
import { loadSigningKey, type SigningKey } from '@ch/cardano/key';
import { isSignedBy, type SignedMessage } from '@ch/cardano/message';
import { ADA_DECIMALS, formatRawAmount } from '@ch/domain/amount';
import { AppError, type ErrorCode } from '@ch/domain/errors';
import type { Activity, Keeper, Market } from '@ch/off-chain/keeper';
import { type ArbRule, decide } from '@ch/off-chain/keeper/plan';
import { z } from 'zod';

import { decodeConfig, decodeKeeperConfig } from '../config.ts';
import { koiosRows, readPools, type TradeChainDeps } from '../trade/chain.ts';
import { PAIR } from '../trade/pair.ts';
import { readVaults, type VaultState } from '../vault/state.ts';
import { walletAddress } from '../wallet-address.ts';
import { KeeperDb, type VaultRecord } from './db.ts';

/** Errors do not keep their type between a Durable Object and its caller, so every method answers with one of these. */
export type Outcome<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string };

/** How far an owner without a vault has come in creating one. */
export type Creating = 'members-confirming' | 'vault' | 'vault-confirming' | null;

export interface UnsignedStep {
  tx: string;
  txHash: string;
  step?: 'members' | 'vault';
}

export type TickResult = 'idle' | 'busy' | 'waiting' | 'no_prices' | 'checked' | 'sent';

const CHALLENGE_MS = 5 * 60_000;
const SESSION_MS = 12 * 3_600_000;
/** A signed transaction that has not landed by then never will: every one built here is valid for less. */
const LOST_MS = 15 * 60_000;
/** How far back to look for something the owner signed that landed without being noted as sent. */
const GIVEN_MS = 2 * 3_600_000;
/** For this long after a member list confirms, the wallet must show its change before the vault is built on it. */
const CATCH_UP_MS = 3 * 60_000;
const AGENT_LOST_MS = 5 * 60_000;
/** How long after a trade its vault is still watched for what the exchanges pay out. */
const PAYOUT_WATCH_MS = 6 * 3_600_000;
const STATUS_TTL_MS = 8_000;
/** The chain index runs on several servers, some a minute behind: a vault one of them misses was last seen here. */
const SEEN_TTL_MS = 3 * 60_000;
const MAX_RULES = 10;

const TxStatus = z.object({ tx_hash: z.string(), num_confirmations: z.number().nullable() });

/**
 * Looks after every vault: who may change its rules, what the agent does with it, and the records both need. One
 * instance serves the whole deployment, because the agent has one wallet and may only spend from it once at a time.
 * It can trade a vault's funds only as the vault's on-chain rules allow, and never holds a user's key.
 */
export class VaultKeeper extends DurableObject<Env> {
  readonly #db: KeeperDb;
  readonly #keepers = new Map<string, Keeper>();
  readonly #status = new Map<string, { readMs: number; seenMs: number; state: VaultState | null; gone: boolean }>();
  /** Owners whose vault has left the chain, while its closing transaction is still being confirmed. */
  readonly #closing = new Set<string>();
  #agent: Promise<SigningKey> | null = null;
  #pools: Market['pools'] | null = null;
  #ticking = false;
  #lastServed = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#db = new KeeperDb(ctx.storage.sql);
  }

  health(): Promise<Outcome<{ agentKeyHash: string }>> {
    return attempt(async () => ({ agentKeyHash: (await this.#key()).keyHash }));
  }

  status(address: string) {
    return attempt(async () => {
      const owner = ownerOf(address);
      await this.#settle(owner);
      const record = this.#db.vault(owner);
      if (!record) return { vault: null, creating: this.#creating(owner) };
      const { state, gone } = await this.#look(record);
      // The record stays until the closing transaction is confirmed, in case it never is.
      if (gone && this.#db.sent(owner).some((tx) => tx.data.kind === 'close')) this.#closing.add(owner);
      if (this.#closing.has(owner)) return { vault: null, creating: null };
      if (!state) throw new AppError('unavailable', 'Your vault could not be read from the chain. Try again shortly.');
      const token = state.assets.find((asset) => `${asset.policyId}${asset.nameHex}` === PAIR.unit)?.quantity ?? 0n;
      return {
        vault: {
          address: record.place.address,
          ada: Number(formatRawAmount(state.lovelace, ADA_DECIMALS)),
          token: Number(formatRawAmount(token, PAIR.decimals)),
          tokenUnit: PAIR.unit,
          spentThisPeriodAda: Number(formatRawAmount(state.spentLovelace, ADA_DECIMALS)),
          dailyLimitAda: record.deployment.rules.dailyLimitLovelace / 1e6,
          agentKeyHash: record.deployment.agentKeyHash,
        },
        inbox: { address: record.place.inboxAddress, waiting: state.waiting },
      };
    });
  }

  // --- rules: anyone may read them, only the owner's wallet may change them ---

  /** A message for the owner's wallet to sign. Signing it starts a session; it moves nothing. */
  challenge(address: string): Promise<Outcome<{ message: string }>> {
    return attempt(() => {
      const owner = this.#ownerWithVault(address);
      const expiresMs = Date.now() + CHALLENGE_MS;
      const message = [
        'Cardano Hackathon: sign in to manage your automations.',
        'This is not a transaction and moves no funds.',
        '',
        `Wallet: ${address}`,
        `Code: ${crypto.randomUUID()}`,
        `Valid until: ${new Date(expiresMs).toISOString()}`,
      ].join('\n');
      this.#db.addChallenge(message, owner, expiresMs, Date.now());
      return { message };
    });
  }

  signIn(address: string, message: string, signed: SignedMessage) {
    return attempt(async () => {
      const owner = ownerOf(address);
      if (!this.#db.takeChallenge(message, owner, Date.now())) {
        throw new AppError('unauthorized', 'That sign-in has expired. Try again.');
      }
      if (!(await isSignedBy(message, signed, owner))) {
        throw new AppError('unauthorized', 'That signature is not from the wallet that owns this vault.');
      }
      const token = hex(crypto.getRandomValues(new Uint8Array(32)));
      const expiresMs = Date.now() + SESSION_MS;
      this.#db.addSession(await hashOf(token), owner, expiresMs, Date.now());
      return { token, expiresAt: new Date(expiresMs).toISOString() };
    });
  }

  rules(address: string): Promise<Outcome<ArbRule[]>> {
    return attempt(() => this.#db.rulesOf(this.#ownerWithVault(address)).rules);
  }

  activity(address: string, limit: number): Promise<Outcome<Activity[]>> {
    return attempt(() => this.#db.rulesOf(this.#ownerWithVault(address)).activity(limit));
  }

  addRule(address: string, token: string, rule: Omit<ArbRule, 'id' | 'enabled'>): Promise<Outcome<ArbRule>> {
    return attempt(async () => {
      const owner = await this.#authorize(address, token);
      if (this.#db.rulesOf(owner).rules.length >= MAX_RULES) {
        throw new AppError('invalid_request', `A vault can have ${MAX_RULES} rules. Delete one first.`);
      }
      const added: ArbRule = { ...rule, id: crypto.randomUUID(), enabled: true };
      this.#db.addRule(owner, added, Date.now());
      return added;
    });
  }

  setRuleEnabled(address: string, token: string, id: string, enabled: boolean): Promise<Outcome<{ id: string }>> {
    return attempt(async () => {
      const owner = await this.#authorize(address, token);
      if (!this.#db.setRuleEnabled(owner, id, enabled)) throw new AppError('not_found', 'That rule is gone.');
      return { id };
    });
  }

  removeRule(address: string, token: string, id: string): Promise<Outcome<{ id: string }>> {
    return attempt(async () => {
      const owner = await this.#authorize(address, token);
      if (!this.#db.removeRule(owner, id)) throw new AppError('not_found', 'That rule is gone.');
      return { id };
    });
  }

  // --- transactions the owner's wallet signs ---

  /**
   * Creating a vault takes two signatures. Call again after each: `conflict` means the last one has not confirmed yet.
   * Asking again before signing simply prepares a fresh copy.
   */
  create(address: string, dailyLimitLovelace: number): Promise<Outcome<UnsignedStep>> {
    return attempt(async () => {
      const owner = ownerOf(address);
      await this.#settle(owner);
      if (this.#db.vault(owner)) throw new AppError('invalid_request', 'This wallet already has a vault.');
      if (this.#db.sent(owner).length > 0) {
        throw new AppError('conflict', 'Waiting for the last transaction to confirm.');
      }
      const { agentKeyHash, token } = { agentKeyHash: (await this.#key()).keyHash, token: this.#chain().koiosToken };
      const { buildMembers, buildVault } = await import('./build.ts');
      const listed = this.#db.members(owner);
      if (!listed) {
        const members = await buildMembers(address, agentKeyHash, token);
        this.#db.built(members.unsigned.txHash, owner, { kind: 'members', seed: members.seed }, Date.now());
        return { step: 'members' as const, tx: members.unsigned.tx, txHash: members.unsigned.txHash };
      }
      const { unsigned, deployment, place } = await buildVault({
        owner: address,
        ownerKeyHash: owner,
        agentKeyHash,
        seed: listed.seed,
        dailyLimitLovelace,
        token,
        after: Date.now() - listed.confirmedMs < CATCH_UP_MS ? listed.txHash : null,
      });
      this.#db.built(unsigned.txHash, owner, { kind: 'vault', deployment, place }, Date.now());
      return { step: 'vault' as const, tx: unsigned.tx, txHash: unsigned.txHash };
    });
  }

  deposit(address: string, amounts: { lovelace: bigint; token: bigint }): Promise<Outcome<UnsignedStep>> {
    return attempt(async () => {
      const { deployment } = this.#recordOf(address);
      const { buildDeposit } = await import('./build.ts');
      const unsigned = await buildDeposit(deployment, address, amounts, this.#chain().koiosToken);
      return { tx: unsigned.tx, txHash: unsigned.txHash };
    });
  }

  close(address: string): Promise<Outcome<UnsignedStep>> {
    return attempt(async () => {
      const { owner, deployment } = this.#recordOf(address);
      const { buildClose } = await import('./build.ts');
      const unsigned = await buildClose(deployment, address, this.#chain().koiosToken);
      this.#db.built(unsigned.txHash, owner, { kind: 'close' }, Date.now());
      return { tx: unsigned.tx, txHash: unsigned.txHash };
    });
  }

  /** Adds the wallet's signature, sends the transaction, and remembers what to record when it lands. */
  submit(tx: string, witnessSet: string): Promise<Outcome<{ txHash: string }>> {
    return attempt(async () => {
      const { submitSigned, txHashOf } = await import('../trade/mesh.ts');
      const txHash = txHashOf(tx);
      // Two tabs can be given the same transaction. Sending it again would be refused, though the first one is fine.
      if (this.#db.isSent(txHash)) return { txHash };
      // Noted first: if this object stops right after sending, the vault is still found and registered.
      this.#db.markSent(txHash, Date.now());
      try {
        await submitSigned(tx, witnessSet, this.#chain().koiosToken);
      } catch (error) {
        this.#db.markSent(txHash, null);
        throw error;
      }
      this.#refresh();
      return { txHash };
    });
  }

  // --- the agent ---

  /** One pass over the vaults that need it, called by cron. Sends at most one transaction: the agent has one wallet. */
  async tick(): Promise<TickResult> {
    if (this.#ticking) return 'busy';
    this.#ticking = true;
    try {
      return await this.#pass();
    } finally {
      this.#ticking = false;
    }
  }

  async #pass(): Promise<TickResult> {
    const agent = await this.#key();
    await this.#settle();
    if (await this.#agentTxInFlight()) return 'waiting';
    const watched = this.#db.watched(Date.now() - PAYOUT_WATCH_MS);
    if (watched.length === 0) return 'idle';

    const deps = this.#chain();
    const [{ minswap, sundae }, states] = await Promise.all([
      readPools(deps),
      readVaults(
        deps,
        watched.map((record) => record.place),
        Date.now(),
      ),
    ]);
    if (!minswap || !sundae) return 'no_prices';
    this.#pools = { minswap, sundae };

    // Start after the vault served last, so a busy one cannot keep the others waiting.
    const next = watched.findIndex((record) => record.owner > this.#lastServed);
    const order = next === -1 ? watched : [...watched.slice(next), ...watched.slice(0, next)];
    for (const record of order) {
      const state = states.get(record.place.address);
      if (!state) continue;
      // Most checks end here, from one read shared by every vault, without loading the transaction builder.
      if (state.waiting === 0 && !this.#matches(record.owner, this.#pools)) continue;
      const keeper = await this.#keeperFor(record, agent);
      await keeper.tick();
      if (this.#db.agentTx()) {
        this.#lastServed = record.owner;
        this.#refresh();
        return 'sent';
      }
    }
    return 'checked';
  }

  /** Whether a rule wants to trade at these prices. Says why in the activity log when none does. */
  #matches(owner: string, pools: Market['pools']): boolean {
    const store = this.#db.rulesOf(owner);
    const now = Date.now();
    const skipped: Activity[] = [];
    for (const rule of store.rules) {
      if (!rule.enabled) continue;
      const decision = decide(pools.minswap, pools.sundae, rule, now);
      if (decision.kind === 'trade') return true;
      skipped.push({ at: now, kind: 'check', ruleId: rule.id, gapBps: decision.gapBps, message: decision.reason });
    }
    for (const entry of skipped) store.log(entry);
    return false;
  }

  async #keeperFor(record: VaultRecord, agent: SigningKey): Promise<Keeper> {
    const open = this.#keepers.get(record.place.address);
    if (open) return open;
    const { openKeeper } = await import('./build.ts');
    const store = this.#db.rulesOf(record.owner);
    const keeper = openKeeper({
      deployment: record.deployment,
      agent,
      token: this.#chain().koiosToken,
      pools: () => {
        if (!this.#pools) throw new Error('No prices were read.');
        return this.#pools;
      },
      sent: (txHash) => this.#db.setAgentTx(txHash === null ? null : { txHash, sentMs: Date.now() }),
      store: {
        get rules() {
          return store.rules.filter((rule) => rule.enabled);
        },
        activity: (limit) => store.activity(limit),
        upsertRule: (rule) => store.upsertRule(rule),
        log: (entry) => store.log(entry.kind === 'error' ? { ...entry, message: explain(entry.message) } : entry),
      },
    });
    this.#keepers.set(record.place.address, keeper);
    return keeper;
  }

  async #agentTxInFlight(): Promise<boolean> {
    const tx = this.#db.agentTx();
    if (!tx) return false;
    const landed = (await this.#confirmed([tx.txHash])).has(tx.txHash);
    if (!landed && Date.now() - tx.sentMs < AGENT_LOST_MS) return true;
    this.#db.setAgentTx(null);
    return false;
  }

  /** Records what the owner's transactions did, once they are on chain. */
  async #settle(owner?: string): Promise<void> {
    // The chain decides what happened, not whether sending seemed to work: for one owner, look at all they were given.
    const given = owner ? this.#db.given(owner, Date.now() - GIVEN_MS) : this.#db.allSent();
    if (given.length === 0) return;
    const confirmed = await this.#confirmed(given.map((tx) => tx.txHash));
    for (const tx of given) {
      if (confirmed.has(tx.txHash)) {
        const { data } = tx;
        if (data.kind === 'members') {
          this.#db.setMembers(tx.owner, { seed: data.seed, txHash: tx.txHash, confirmedMs: Date.now() });
        }
        if (data.kind === 'vault') {
          const record = { owner: tx.owner, ...data };
          if ((await this.#look(record)).gone) continue; // Confirmed, but not yet where the vault is read from.
          this.#db.addVault(record);
        }
        if (data.kind === 'close') {
          this.#db.removeVault(tx.owner);
          this.#status.delete(tx.owner);
        }
      } else if (tx.sentMs === null || Date.now() - tx.sentMs < LOST_MS) {
        continue;
      }
      this.#db.forget(tx.txHash);
      this.#closing.delete(tx.owner);
    }
  }

  #creating(owner: string): Creating {
    const sent = this.#db.sent(owner).map((tx) => tx.data.kind);
    if (sent.includes('vault')) return 'vault-confirming';
    if (this.#db.members(owner)) return 'vault';
    return sent.includes('members') ? 'members-confirming' : null;
  }

  /** Which of these have a block on top of them, so the next transaction can safely spend what they made. */
  async #confirmed(txHashes: string[]): Promise<Set<string>> {
    const rows = await koiosRows(this.#chain(), '/tx_status', { _tx_hashes: txHashes });
    return new Set(
      z
        .array(TxStatus)
        .parse(rows)
        .flatMap((row) => ((row.num_confirmations ?? 0) > 0 ? [row.tx_hash] : [])),
    );
  }

  /**
   * The vault on chain, shared between the browser tabs asking about it. `gone` says the latest read did not find it;
   * `state` is then what was last seen, if that was recent.
   */
  async #look(record: VaultRecord): Promise<{ state: VaultState | null; gone: boolean }> {
    const now = Date.now();
    const known = this.#status.get(record.owner);
    if (known && now - known.readMs < STATUS_TTL_MS) return known;
    const found = (await readVaults(this.#chain(), [record.place], now)).get(record.place.address);
    const recent = known && now - known.seenMs < SEEN_TTL_MS ? known : undefined;
    const look = found
      ? { readMs: now, seenMs: now, state: found, gone: false }
      : { readMs: now, seenMs: recent?.seenMs ?? 0, state: recent?.state ?? null, gone: true };
    this.#status.set(record.owner, look);
    return look;
  }

  /** Reads the chain again next time, keeping what was last seen. */
  #refresh(): void {
    for (const look of this.#status.values()) look.readMs = 0;
  }

  async #authorize(address: string, token: string): Promise<string> {
    const owner = this.#ownerWithVault(address);
    if (!token || !this.#db.hasSession(await hashOf(token), owner, Date.now())) {
      throw new AppError('unauthorized', 'Sign in with your wallet to change its automations.');
    }
    return owner;
  }

  #ownerWithVault(address: string): string {
    return this.#recordOf(address).owner;
  }

  #recordOf(address: string): VaultRecord {
    const record = this.#db.vault(ownerOf(address));
    if (!record) throw new AppError('not_found', 'This wallet has no vault yet.');
    return record;
  }

  #key(): Promise<SigningKey> {
    this.#agent ??= loadSigningKey(decodeKeeperConfig(this.env).signingKey);
    return this.#agent;
  }

  #chain(): TradeChainDeps {
    return { fetchFn: (input, init) => fetch(input, init), koiosToken: decodeConfig(this.env).koiosToken };
  }
}

async function attempt<T>(run: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, code: error.code, message: error.message };
    console.error(
      JSON.stringify({ event: 'keeper_failed', error: error instanceof Error ? error.message : String(error) }),
    );
    return { ok: false, code: 'internal', message: 'Something went wrong.' };
  }
}

/** A failed trade in words for its owner. The provider's own text goes to the logs: it can name hosts and headers. */
function explain(detail: string): string {
  console.warn(JSON.stringify({ event: 'keeper_trade_failed', detail }));
  return /insufficient|not enough|UTxO Balance/i.test(detail)
    ? 'The agent is out of test ADA for network fees. Nothing was spent'
    : 'This trade could not be sent. Nothing was spent; trying again shortly';
}

function ownerOf(address: string): string {
  return walletAddress(address).paymentCredential.hash;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Sessions are kept as hashes, so the stored records cannot be used to sign in. */
async function hashOf(token: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}
