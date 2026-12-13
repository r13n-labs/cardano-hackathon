import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { readPeriodState } from "../vault.js";
import type { KeeperHub } from "./hub.js";
import type { ArbRule, Venue } from "./plan.js";
import type { FakePriceSource } from "./sources.js";
import { NotReady, ownerKeyHashOf, type TxApi } from "./txapi.js";

// The protocol API the web app talks to: every user's vault, its automations
// and activity, the live market, and the transactions a user signs in their
// browser wallet. JSON in, JSON out. A vault is addressed by its owner's
// wallet address. There is no sign-in, so it is for this machine only: main.ts
// listens on localhost, and only pages served from localhost may call it.
//
//   GET    /health                          { ok, prices: "live" | "fake", agentKeyHash, tokenUnit }
//   GET    /market                          live prices and the gap
//   GET    /vaults/:owner                   the vault: balances, daily spend, inbox (vault: null if none)
//   GET    /vaults/:owner/rules             its automations
//   POST   /vaults/:owner/rules             { text, minGapPct?, tradeAda?, slippagePct?, minProfitAda?, cooldownSec? }
//   PATCH  /vaults/:owner/rules/:id         { enabled }
//   DELETE /vaults/:owner/rules/:id
//   GET    /vaults/:owner/activity?limit=   checks, trades and sweeps, newest first
//   POST   /tx/vault/create                 { owner, dailyLimitAda } -> { step, tx, txHash } (twice: members, vault)
//   POST   /tx/vault/deposit                { owner, ada?, token?, assets? } -> { tx, txHash }
//   POST   /tx/vault/close                  { owner } -> { tx, txHash }
//   POST   /tx/sundae/cancel                { owner, order: "txHash#index" } -> { tx, txHash }
//   POST   /tx/submit                       { tx, witnessSet } -> { txHash }
//   POST   /demo/push                       { venue, pct }: move a fake pool's price (fake prices only)
//
// A 409 means "not yet": retry after a confirmation lands.

export type ServerDeps = {
  hub: KeeperHub;
  txApi: TxApi;
  /** Present when prices are fake: the demo can move them. */
  fakes?: Record<Venue, FakePriceSource>;
  tokenUnit: string;
};

const ADA = 1_000_000;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A rule from the API's friendly units, with defaults for anything left out. */
export function ruleFromRequest(body: Record<string, unknown>, id = randomUUID()): ArbRule {
  const num = (key: string, fallback: number) => {
    const value = body[key];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new HttpError(400, `${key} must be a non-negative number`);
    }
    return value;
  };
  const tradeAda = num("tradeAda", 100);
  const slippagePct = num("slippagePct", 0.5);
  // Either would make every check of this rule fail, and with it the checks of the rules after it.
  if (tradeAda <= 0) throw new HttpError(400, "tradeAda must be above zero");
  if (slippagePct > 100) throw new HttpError(400, "slippagePct cannot be above 100");
  return {
    id,
    text: typeof body.text === "string" && body.text.trim() ? body.text.trim() : "Arbitrage between Minswap and Sundae",
    enabled: true,
    minGapBps: Math.round(num("minGapPct", 1) * 100),
    tradeLovelace: Math.round(tradeAda * ADA),
    slippageBps: Math.round(slippagePct * 100),
    minProfitLovelace: Math.round(num("minProfitAda", 0) * ADA),
    cooldownMs: Math.round(num("cooldownSec", 60) * 1000),
  };
}

/** Pages this API answers: the web app, served from this machine. */
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  // A browser sends other content types across origins without asking first, which would skip the check above.
  if (req.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
    throw new HttpError(415, "send application/json");
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, "expected a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const { origin } = res.req.headers;
  res.writeHead(status, {
    "content-type": "application/json",
    ...(origin !== undefined && LOCAL_ORIGIN.test(origin) ? { "access-control-allow-origin": origin, vary: "origin" } : {}),
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(body, (_key, value) => (typeof value === "bigint" ? value.toString() : value)));
}

function text(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${key} is required`);
  return value.trim();
}

async function vaultStatus(deps: ServerDeps, owner: string) {
  const entry = deps.hub.get(ownerKeyHashOf(owner));
  if (!entry) return { vault: null };
  const { vault } = entry;
  const utxo = await vault.fetch();
  const quantity = (unit: string) => Number(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? 0);
  const period = readPeriodState(utxo, vault.periodLimitHash);
  const inbox = await vault.fetchInbox();
  return {
    vault: {
      address: vault.scripts.address,
      ada: quantity("lovelace") / ADA,
      token: quantity(deps.tokenUnit) / ADA,
      tokenUnit: deps.tokenUnit,
      assets: utxo.output.amount.filter((a) => a.unit !== "lovelace" && a.unit !== vault.scripts.nftUnit),
      spentThisPeriodAda: period.accSpend / ADA,
      dailyLimitAda: vault.deployment.rules.dailyLimitLovelace / ADA,
      agentKeyHash: vault.deployment.agentKeyHash,
    },
    inbox: { address: vault.scripts.inboxAddress, waiting: inbox.length },
  };
}

async function route(deps: ServerDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://keeper");
  const parts = url.pathname.split("/").filter(Boolean);
  const method = req.method ?? "GET";
  if (req.headers.origin !== undefined && !LOCAL_ORIGIN.test(req.headers.origin)) {
    throw new HttpError(403, "this API only answers pages on this machine");
  }
  if (method === "OPTIONS") return send(res, 204, {});

  if (method === "GET" && parts[0] === "health") {
    return send(res, 200, {
      ok: true,
      prices: deps.fakes ? "fake" : "live",
      agentKeyHash: deps.hub.opts.agentKeyHash,
      tokenUnit: deps.tokenUnit,
    });
  }
  if (method === "GET" && parts[0] === "market") return send(res, 200, deps.hub.market);

  if (parts[0] === "vaults" && parts[1]) {
    const owner = parts[1];
    if (method === "GET" && parts.length === 2) return send(res, 200, await vaultStatus(deps, owner));
    const entry = deps.hub.get(ownerKeyHashOf(owner));
    if (!entry) throw new HttpError(404, "no vault for this wallet");
    if (method === "GET" && parts[2] === "activity") {
      return send(res, 200, entry.store.activity(Number(url.searchParams.get("limit") ?? 100)));
    }
    if (parts[2] === "rules") {
      const id = parts[3];
      if (method === "GET" && !id) return send(res, 200, entry.store.rules);
      if (method === "POST" && !id) {
        const rule = ruleFromRequest(await readJson(req));
        entry.store.upsertRule(rule);
        return send(res, 201, rule);
      }
      const rule = entry.store.rules.find((r) => r.id === id);
      if (!rule) throw new HttpError(404, "no such rule");
      if (method === "PATCH") {
        const body = await readJson(req);
        const updated = { ...rule, enabled: body.enabled === undefined ? rule.enabled : body.enabled === true };
        entry.store.upsertRule(updated);
        return send(res, 200, updated);
      }
      if (method === "DELETE") {
        entry.store.removeRule(rule.id);
        return send(res, 200, { deleted: rule.id });
      }
    }
  }

  if (method === "POST" && parts[0] === "tx") {
    const body = await readJson(req);
    const action = parts.slice(1).join("/");
    if (action === "submit") {
      return send(res, 200, { txHash: await deps.txApi.submit(text(body, "tx"), text(body, "witnessSet")) });
    }
    const owner = text(body, "owner");
    if (action === "vault/create") {
      const limit = Number(body.dailyLimitAda ?? 100);
      if (!Number.isFinite(limit) || limit <= 0) throw new HttpError(400, "dailyLimitAda must be positive");
      return send(res, 200, await deps.txApi.createVault(owner, limit));
    }
    if (action === "vault/deposit") {
      const assets = Array.isArray(body.assets) ? (body.assets as { unit: string; quantity: string }[]) : [];
      const ada = Number(body.ada ?? 0);
      if (ada > 0) assets.push({ unit: "lovelace", quantity: String(Math.round(ada * ADA)) });
      const token = Number(body.token ?? 0);
      if (token > 0) assets.push({ unit: deps.tokenUnit, quantity: String(Math.round(token * ADA)) });
      if (assets.length === 0) throw new HttpError(400, "nothing to deposit");
      return send(res, 200, await deps.txApi.deposit(owner, assets));
    }
    if (action === "vault/close") return send(res, 200, await deps.txApi.close(owner));
    if (action === "sundae/cancel") {
      const [txHash, index] = text(body, "order").split("#");
      if (!txHash || index === undefined) throw new HttpError(400, "order is txHash#index");
      return send(res, 200, await deps.txApi.cancelSundae(owner, { txHash, outputIndex: Number(index) }));
    }
  }

  if (method === "POST" && parts[0] === "demo" && parts[1] === "push") {
    if (!deps.fakes) throw new HttpError(400, "prices are live; nothing to push");
    const body = await readJson(req);
    const venue = body.venue === "sundae" ? "sundae" : "minswap";
    const pct = typeof body.pct === "number" ? body.pct : 3;
    deps.fakes[venue].push(Math.round(pct * 100));
    return send(res, 200, { pushed: venue, pct });
  }
  throw new HttpError(404, "not found");
}

export function createKeeperServer(deps: ServerDeps): Server {
  return createServer((req, res) => {
    route(deps, req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : error instanceof NotReady ? 409 : 400;
      send(res, status, { error: error instanceof Error ? error.message : String(error) });
    });
  });
}
