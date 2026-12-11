import type { IFetcher, ISubmitter } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

// Shared, framework-agnostic pieces: the on-chain blueprint bundled in at
// build time (see scripts/bundle-blueprint.mjs), the provider type, and the
// chain's clock. No Node-only dependencies, so safe in a browser bundle.

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named.
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** The blueprint inlined at build time, or null if none was bundled. */
export { bundledBlueprint };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

/**
 * The compiled code of a validator, by the end of its title. Aiken prefixes
 * titles with the module name, e.g. "vault_guard.vault_guard.withdraw".
 */
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return validator.compiledCode;
}

/** A bundled validator's compiled code; throws when no blueprint was bundled. */
export function validatorCode(suffix: string): string {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint bundled: build the on-chain component first (`just build`).");
  }
  return findValidator(bundledBlueprint, suffix);
}

/**
 * Where transactions are read and sent. Every Mesh provider (BlockfrostProvider,
 * YaciProvider, ...) is both. Give a MeshWallet the same provider object: its
 * UTxO reads are cached for 10 s, and a submit clears that cache.
 */
export type ChainProvider = IFetcher & ISubmitter;

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}
