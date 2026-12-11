// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { AgentVault, createVault } from "@harness/off-chain";
//
// Node-only helpers (building a wallet from environment variables, persisting
// a vault deployment) live behind the "@harness/off-chain/node" subpath so they
// never reach a browser bundle.
export * from "./chain.js";
export * from "./tusd.js";
export * from "./vault.js";
