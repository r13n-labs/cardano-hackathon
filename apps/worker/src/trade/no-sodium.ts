/**
 * Stands in for `libsodium-wrappers-sumo`, which Mesh loads for signing. It compiles WebAssembly at run time, which
 * Workers do not allow, and the Worker never signs: it builds unsigned transactions and the user's wallet signs them.
 */
const sodium = { ready: Promise.resolve() };

export default sodium;
export const ready = sodium.ready;
