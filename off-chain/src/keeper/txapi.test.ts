import { beforeEach, describe, expect, it, vi } from "vitest";

import type { KeeperHub } from "./hub.js";
import { createKeeperServer, ruleFromRequest } from "./server.js";
import { NotReady, TxApi } from "./txapi.js";

// The create flow's memory, with the chain and the transaction builders replaced.

let built = 0;
let land: () => void = () => {};
let lose: (error: Error) => void = () => {};

vi.mock("../node.js", () => ({
  waitForTx: () =>
    new Promise<void>((resolve, reject) => {
      land = resolve;
      lose = reject;
    }),
}));
vi.mock("@meshsdk/transaction", () => ({ addWitnesses: async (tx: string) => tx }));
vi.mock("../vault.js", async (original) => ({
  ...(await original<typeof import("../vault.js")>()),
  launchVaultSettings: async () => {
    built += 1;
    return { built: { tx: `members-${built}`, txHash: `members-${built}` }, settingsSeed: { txHash: `seed-${built}`, outputIndex: 0 } };
  },
  createVault: async (input: { settingsSeed: { txHash: string } }) => ({
    built: { tx: "vault", txHash: "vault" },
    deployment: { settingsSeed: input.settingsSeed },
  }),
}));

const OWNER = "addr_test1qqvf2f3dn3knel08pt65jhqtetyjumg8dg95y8veq6e8ccqv3srk53v3k8my76gg4sypd5rmxv3n5lxm4hzqfmw0rd8qdev9gm";
const added: unknown[] = [];
const hub = {
  opts: { agentKeyHash: "ab".repeat(28), network: "preprod", provider: { submitTx: async (tx: string) => tx } },
  get: () => undefined,
  add: (deployment: unknown) => added.push(deployment),
} as unknown as KeeperHub;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  built = 0;
  added.length = 0;
});

describe("creating a vault", () => {
  it("builds the member list again when the first signature was declined", async () => {
    const api = new TxApi(hub);
    expect(await api.createVault(OWNER, 100)).toMatchObject({ step: "members", txHash: "members-1" });
    expect(await api.createVault(OWNER, 100)).toMatchObject({ step: "members", txHash: "members-2" });
  });

  it("waits for a sent member list, then uses the one that landed", async () => {
    const api = new TxApi(hub);
    await api.createVault(OWNER, 100);
    await api.createVault(OWNER, 100);
    await api.submit("members-1", "");
    await expect(api.createVault(OWNER, 100)).rejects.toThrow(NotReady);
    land();
    await settle();
    expect(await api.createVault(OWNER, 100)).toMatchObject({ step: "vault" });
    await api.submit("vault", "");
    land();
    await settle();
    expect(added).toEqual([{ settingsSeed: { txHash: "seed-1", outputIndex: 0 } }]);
  });

  it("starts over when a sent member list never lands", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = new TxApi(hub);
    await api.createVault(OWNER, 100);
    await api.submit("members-1", "");
    lose(new Error("not confirmed in time"));
    await settle();
    expect(await api.createVault(OWNER, 100)).toMatchObject({ step: "members", txHash: "members-2" });
  });
});

describe("the local API", () => {
  it("refuses rules the keeper cannot run", () => {
    expect(() => ruleFromRequest({ tradeAda: 0 })).toThrow("above zero");
    expect(() => ruleFromRequest({ slippagePct: 101 })).toThrow("above 100");
    expect(ruleFromRequest({ tradeAda: 15 }, "r1")).toMatchObject({ id: "r1", tradeLovelace: 15_000_000 });
  });

  it("answers only pages on this machine, and only JSON", async () => {
    const server = createKeeperServer({ hub, txApi: new TxApi(hub), tokenUnit: "" }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const { port } = server.address() as { port: number };
      const call = (path: string, init: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);
      const elsewhere = await call("/health", { headers: { origin: "https://example.com" } });
      expect([elsewhere.status, elsewhere.headers.get("access-control-allow-origin")]).toEqual([403, null]);
      const local = await call("/health", { headers: { origin: "http://localhost:5173" } });
      expect([local.status, local.headers.get("access-control-allow-origin")]).toEqual([200, "http://localhost:5173"]);
      const form = await call("/tx/vault/create", { method: "POST", body: "{}", headers: { "content-type": "text/plain" } });
      expect(form.status).toBe(415);
    } finally {
      server.close();
    }
  });
});
