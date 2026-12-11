import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { readPeriodState } from "../vault.js";
import type { Keeper, KeeperStore } from "./keeper.js";
import type { ArbRule, Venue } from "./plan.js";
import type { FakePriceSource } from "./sources.js";

// The keeper's HTTP API, read by the web app's Automations page and used by
// the chat assistant to create rules. JSON in, JSON out, CORS open.
//
//   GET    /status          vault, spending, inbox, prices and gap
//   GET    /rules           the automations
//   POST   /rules           { text, minGapPct?, tradeAda?, slippagePct?, minProfitAda?, cooldownSec? }
//   PATCH  /rules/:id       { enabled }
//   DELETE /rules/:id
//   GET    /activity?limit= checks, trades and sweeps, newest first
//   POST   /demo/push       { venue, pct }: move a fake pool's price (fake prices only)

export type ServerDeps = {
  keeper: Keeper;
  store: KeeperStore;
  /** Present when prices are fake: the demo can move them. */
  fakes?: Record<Venue, FakePriceSource>;
  tokenUnit: string;
};

const ADA = 1_000_000;

/** A rule from the API's friendly units, with defaults for anything left out. */
export function ruleFromRequest(body: Record<string, unknown>, id = randomUUID()): ArbRule {
  const num = (key: string, fallback: number) => {
    const value = body[key];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new Error(`${key} must be a non-negative number`);
    }
    return value;
  };
  return {
    id,
    text: typeof body.text === "string" && body.text.trim() ? body.text.trim() : "Arbitrage between Minswap and Sundae",
    enabled: true,
    minGapBps: Math.round(num("minGapPct", 1) * 100),
    tradeLovelace: Math.round(num("tradeAda", 100) * ADA),
    slippageBps: Math.round(num("slippagePct", 0.5) * 100),
    minProfitLovelace: Math.round(num("minProfitAda", 0) * ADA),
    cooldownMs: Math.round(num("cooldownSec", 60) * 1000),
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("expected a JSON object");
  return parsed as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(body, (_key, value) => (typeof value === "bigint" ? value.toString() : value)));
}

async function status({ keeper, tokenUnit }: ServerDeps) {
  const vault = keeper.vaultHandle;
  const utxo = await vault.fetch();
  const quantity = (unit: string) => Number(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? 0);
  const period = readPeriodState(utxo, vault.periodLimitHash);
  const inbox = await vault.fetchInbox();
  return {
    vault: {
      address: vault.scripts.address,
      ada: quantity("lovelace") / ADA,
      token: quantity(tokenUnit) / ADA,
      tokenUnit,
      spentThisPeriodAda: period.accSpend / ADA,
      dailyLimitAda: vault.deployment.rules.dailyLimitLovelace / ADA,
    },
    inbox: { address: vault.scripts.inboxAddress, waiting: inbox.length },
    market: keeper.market,
  };
}

export function createKeeperServer(deps: ServerDeps): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://keeper");
      const [, first, id] = url.pathname.split("/");
      if (req.method === "OPTIONS") return send(res, 204, {});

      if (req.method === "GET" && first === "status") return send(res, 200, await status(deps));
      if (req.method === "GET" && first === "activity") {
        return send(res, 200, deps.store.activity(Number(url.searchParams.get("limit") ?? 100)));
      }
      if (first === "rules") {
        if (req.method === "GET" && !id) return send(res, 200, deps.store.rules);
        if (req.method === "POST" && !id) {
          const rule = ruleFromRequest(await readJson(req));
          deps.store.upsertRule(rule);
          return send(res, 201, rule);
        }
        const rule = deps.store.rules.find((r) => r.id === id);
        if (!rule) return send(res, 404, { error: "no such rule" });
        if (req.method === "PATCH") {
          const body = await readJson(req);
          const updated = { ...rule, enabled: body.enabled === undefined ? rule.enabled : body.enabled === true };
          deps.store.upsertRule(updated);
          return send(res, 200, updated);
        }
        if (req.method === "DELETE") {
          deps.store.removeRule(rule.id);
          return send(res, 200, { deleted: rule.id });
        }
      }
      if (req.method === "POST" && first === "demo" && id === "push") {
        if (!deps.fakes) return send(res, 400, { error: "prices are live; nothing to push" });
        const body = await readJson(req);
        const venue = body.venue === "sundae" ? "sundae" : "minswap";
        const pct = typeof body.pct === "number" ? body.pct : 3;
        deps.fakes[venue].push(Math.round(pct * 100));
        return send(res, 200, { pushed: venue, pct });
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 400, { error: String((error as Error).message ?? error) });
    }
  });
}
