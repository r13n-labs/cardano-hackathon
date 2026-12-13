import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { type Activity, MAX_ACTIVITY, type RuleStore } from "./keeper.js";
import type { ArbRule } from "./plan.js";

type KeeperState = { rules: ArbRule[]; activity: Activity[] };

/** Rules and activity, kept in memory and optionally in a JSON file. */
export class KeeperStore implements RuleStore {
  private state: KeeperState = { rules: [], activity: [] };

  constructor(private readonly path?: string) {
    if (path && existsSync(path)) this.state = JSON.parse(readFileSync(path, "utf-8")) as KeeperState;
  }

  get rules(): ArbRule[] {
    return this.state.rules;
  }

  activity(limit = 100): Activity[] {
    return this.state.activity.slice(-limit).reverse();
  }

  upsertRule(rule: ArbRule): void {
    this.state.rules = [...this.state.rules.filter((r) => r.id !== rule.id), rule];
    this.save();
  }

  removeRule(id: string): boolean {
    const before = this.state.rules.length;
    this.state.rules = this.state.rules.filter((r) => r.id !== id);
    this.save();
    return this.state.rules.length < before;
  }

  log(entry: Activity): void {
    this.state.activity = [...this.state.activity, entry].slice(-MAX_ACTIVITY);
    this.save();
  }

  private save(): void {
    if (this.path) writeFileSync(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
  }
}
