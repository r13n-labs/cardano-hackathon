/**
 * Shares one read of a rate-limited provider between everyone asking within `ttlMs`, per running instance of the
 * Worker. Only finished results are kept: Workers do not let one request wait on another's pending I/O. A failed read
 * is not kept, and `keep` can turn down a partial one.
 */
export function remember<A, T>(
  ttlMs: number,
  read: (arg: A) => Promise<T>,
  keep: (value: T) => boolean = () => true,
): (arg: A) => Promise<T> {
  let last: { value: T; at: number } | null = null;
  return async (arg) => {
    if (last && Date.now() - last.at < ttlMs) return last.value;
    const value = await read(arg);
    if (keep(value)) last = { value, at: Date.now() };
    return value;
  };
}
