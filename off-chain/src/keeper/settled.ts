import { MINSWAP_V2_PREPROD } from "@ch/adapters/minswap/pool";

import { SUNDAE_V4_PREPROD_ORDER_SCRIPT } from "../vault.js";

// Whether a keeper trade has settled: none of the DEX orders it placed is still
// open. Read through Koios (keyless, preprod). The keeper places no new trade
// while the last one's orders wait, so an order that cannot fill (say, at a
// stale price) never piles up behind more of the same.

const KOIOS_PREPROD = "https://preprod.koios.rest/api/v1";
const ORDER_SCRIPTS = new Set([MINSWAP_V2_PREPROD.orderScriptHash, SUNDAE_V4_PREPROD_ORDER_SCRIPT]);

async function koios<T>(path: string, body: unknown, token: string | undefined): Promise<T> {
  const response = await fetch(`${KOIOS_PREPROD}/${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Koios answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

/** `token`: an optional Koios API token, for its higher limits. */
export async function preprodOrdersSettled(txHash: string, token?: string): Promise<boolean> {
  const [tx] = await koios<{ outputs: { tx_index: number; payment_addr: { cred: string } }[] }[]>(
    "tx_info",
    { _tx_hashes: [txHash] },
    token,
  );
  if (tx === undefined) return false; // not indexed yet
  const orders = tx.outputs.filter((o) => ORDER_SCRIPTS.has(o.payment_addr.cred));
  if (orders.length === 0) return true;
  const states = await koios<{ is_spent: boolean }[]>(
    "utxo_info",
    { _utxo_refs: orders.map((o) => `${txHash}#${o.tx_index}`) },
    token,
  );
  return states.length === orders.length && states.every((s) => s.is_spent);
}
