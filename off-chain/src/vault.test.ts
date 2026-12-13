import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./chain.js";
import { type VaultDeployment, vaultScripts } from "./vault.js";

// A vault's address is the hash of its compiled rules. If a change to the validators, the compiler or the library
// moves it, every vault already on preprod would be derived wrongly and its funds looked for in the wrong place.
describe.skipIf(!hasBundledBlueprint())("the preprod demo vault", () => {
  it("still derives to its on-chain address", () => {
    const deployment = JSON.parse(readFileSync(new URL("../vault.json", import.meta.url), "utf-8")) as VaultDeployment;
    const scripts = vaultScripts(deployment, 0);
    expect(scripts.address).toBe("addr_test1wr6zc9cvhcqqdc0p2f9y9k0ty6lv233900yaqr4vcsqum2smlq04t");
    expect(scripts.inboxHash).toBe("f1efccb78f6fd586bbfa99e71e8a497aaea1707226d0310d8deb57eb");
  });
});
