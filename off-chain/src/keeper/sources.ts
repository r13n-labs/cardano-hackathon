import type { PoolSnapshot, Venue } from "./plan.js";

/** Where the keeper reads one venue's pool. */
export interface PriceSource {
  readonly venue: Venue;
  read(): Promise<PoolSnapshot>;
}

/**
 * A pool whose reserves are set by hand: for local tests, and for a demo with
 * no live pools. `set` moves its price; `push` moves it by a percentage.
 */
export class FakePriceSource implements PriceSource {
  private snapshot: PoolSnapshot;

  constructor(snapshot: PoolSnapshot) {
    this.snapshot = snapshot;
  }

  get venue(): Venue {
    return this.snapshot.venue;
  }

  async read(): Promise<PoolSnapshot> {
    return this.snapshot;
  }

  set(reserves: { reserveAda: bigint; reserveToken: bigint }): void {
    this.snapshot = { ...this.snapshot, ...reserves };
  }

  /** Make the token `bps` basis points dearer (negative: cheaper) in ADA. */
  push(bps: number): void {
    const scaled = (this.snapshot.reserveToken * 10_000n) / BigInt(10_000 + bps);
    this.snapshot = { ...this.snapshot, reserveToken: scaled };
  }
}
