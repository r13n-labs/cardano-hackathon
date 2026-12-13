import { DurableObject } from 'cloudflare:workers';

export interface AdmissionLimits {
  turnsPerWindow: number;
  maxActiveRuns: number;
}

export type AdmissionResult =
  | { ok: true; permit: string }
  | { ok: false; code: 'rate_limited' | 'budget_exhausted'; retryAfterSeconds: number };

const WINDOW_MS = 15 * 60_000;
/** A permit not released by then is treated as released: its run died without saying so. */
const PERMIT_TTL_MS = 3 * 60_000;

/**
 * Admission for model turns: a per-client rate limit and a global cap on concurrent runs. One instance serves the
 * whole deployment. State is in memory, so limits reset if the object is evicted; that only ever loosens them for a
 * moment and never grants financial authority, which this workspace does not have.
 */
export class AgentAdmission extends DurableObject<Env> {
  #turns = new Map<string, number[]>();
  #permits = new Map<string, number>();

  admit(clientKey: string, limits: AdmissionLimits, nowMs: number): AdmissionResult {
    for (const [permit, expiresMs] of this.#permits) if (expiresMs <= nowMs) this.#permits.delete(permit);
    for (const [key, turns] of this.#turns) {
      if ((turns.at(-1) ?? 0) <= nowMs - WINDOW_MS) this.#turns.delete(key);
    }
    const recent = (this.#turns.get(clientKey) ?? []).filter((at) => at > nowMs - WINDOW_MS);
    const oldest = recent[0];
    if (recent.length >= limits.turnsPerWindow && oldest !== undefined) {
      this.#turns.set(clientKey, recent);
      return { ok: false, code: 'rate_limited', retryAfterSeconds: Math.ceil((oldest + WINDOW_MS - nowMs) / 1000) };
    }
    if (this.#permits.size >= limits.maxActiveRuns) {
      return { ok: false, code: 'budget_exhausted', retryAfterSeconds: 30 };
    }
    recent.push(nowMs);
    this.#turns.set(clientKey, recent);
    const permit = crypto.randomUUID();
    this.#permits.set(permit, nowMs + PERMIT_TTL_MS);
    return { ok: true, permit };
  }

  release(permit: string): void {
    this.#permits.delete(permit);
  }
}
