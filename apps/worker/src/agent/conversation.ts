import { DurableObject } from 'cloudflare:workers';
import { createAgent, DEFAULT_TURN_LIMITS, runTurn } from '@ch/agent-runtime/agent';
import { isTerminal, type PublicAgentEvent, toPublicEvent } from '@ch/agent-runtime/events';
import { createModelSource } from '@ch/agent-runtime/models';
import { assertExactTools } from '@ch/agent-runtime/tools';
import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import { drizzle } from 'drizzle-orm/d1';

import { chainReaderFor } from '../chain.ts';
import { decodeAgentConfig, decodeConfig } from '../config.ts';
import { readPools } from '../trade/chain.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { proposalFrom } from './proposals.ts';
import { APPROVED_TOOLS, createTools } from './tools.ts';

export type StartResult =
  | { ok: true; runId: string; started: boolean }
  | { ok: false; code: 'conflict'; message: string };

interface Run {
  id: string;
  events: PublicAgentEvent[];
  done: boolean;
  stopped: boolean;
  agent: Agent | null;
  wake: Set<() => void>;
}

/** Finalized messages kept as context; older ones are dropped from the front. */
const MAX_MESSAGES = 40;
/** What the user wrote, kept so a drafted value can be checked against their own words. */
const MAX_SAID = 20;
/** Finished runs kept so a reconnecting browser can replay them. */
const MAX_RUNS = 5;

const encoder = new TextEncoder();

/**
 * One guest conversation. It admits one turn at a time, runs it with tools that read or draft, and keeps the events so the
 * browser can stream and reconnect. History lives in memory only: guest chat is not saved.
 */
export class ConversationAgent extends DurableObject<Env> {
  #messages: AgentMessage[] = [];
  #said: string[] = [];
  #runs = new Map<string, Run>();
  #runByMessageId = new Map<string, string>();
  #active: string | null = null;

  startTurn(input: { messageId: string; text: string; permit: string }): StartResult {
    const existing = this.#runByMessageId.get(input.messageId);
    if (existing) return { ok: true, runId: existing, started: false };
    if (this.#active) return { ok: false, code: 'conflict', message: 'An answer is still being written.' };
    const run: Run = { id: crypto.randomUUID(), events: [], done: false, stopped: false, agent: null, wake: new Set() };
    this.#runs.set(run.id, run);
    this.#runByMessageId.set(input.messageId, run.id);
    this.#active = run.id;
    this.#forgetOldRuns();
    this.#said = [...this.#said, input.text].slice(-MAX_SAID);
    this.ctx.waitUntil(this.#execute(run, input.text, input.permit));
    return { ok: true, runId: run.id, started: true };
  }

  /** Server-sent events for a run, starting after the given event id. Null when the run is unknown. */
  events(runId: string, afterId: number): ReadableStream<Uint8Array> | null {
    const run = this.#runs.get(runId);
    if (!run) return null;
    let next = Math.max(0, afterId);
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        for (;;) {
          const event = run.events[next];
          if (event) {
            next += 1;
            controller.enqueue(encoder.encode(`id: ${next}\nevent: agent\ndata: ${JSON.stringify(event)}\n\n`));
            if (isTerminal(event)) controller.close();
            return;
          }
          if (run.done) {
            controller.close();
            return;
          }
          await new Promise<void>((resolve) => run.wake.add(resolve));
        }
      },
    });
  }

  stop(runId: string): boolean {
    const run = this.#runs.get(runId);
    if (!run || run.done) return false;
    run.stopped = true;
    run.agent?.abort();
    return true;
  }

  async #execute(run: Run, text: string, permit: string): Promise<void> {
    try {
      const agentConfig = decodeAgentConfig(this.env);
      if (!agentConfig.model) {
        this.#push(run, { type: 'error', code: 'provider_unavailable', message: 'Chat is not available right now.' });
        return;
      }
      const config = decodeConfig(this.env);
      const source = createModelSource(agentConfig.model);
      const tools = createTools({
        db: drizzle(this.env.DB),
        config,
        reader: () => chainReaderFor(config),
        nowMs: () => Date.now(),
        said: () => this.#said.join('\n'),
        pools: () => readPools({ fetchFn: (input, init) => fetch(input, init), koiosToken: config.koiosToken }),
      });
      assertExactTools(tools, APPROVED_TOOLS);
      const agent = createAgent({
        model: source.model,
        streamFn: source.streamFn,
        ...(source.getApiKey ? { getApiKey: source.getApiKey } : {}),
        systemPrompt: SYSTEM_PROMPT,
        tools,
        messages: [...this.#messages],
        limits: DEFAULT_TURN_LIMITS,
        sessionId: this.ctx.id.toString(),
      });
      run.agent = agent;
      const known = new Set<string>(APPROVED_TOOLS);
      const unsubscribe = agent.subscribe((event) => {
        const visible = toPublicEvent(event, known);
        if (!visible) return;
        const proposal =
          event.type === 'tool_execution_end' && !event.isError ? proposalFrom(event.toolName, event.result) : null;
        this.#push(run, proposal && visible.type === 'tool_completed' ? { ...visible, proposal } : visible);
      });
      const outcome = await runTurn(agent, text, DEFAULT_TURN_LIMITS.deadlineMs).finally(unsubscribe);
      if (outcome.status === 'settled') {
        this.#messages = keepRecent(agent.state.messages);
        this.#push(run, { type: 'settled' });
      } else if (run.stopped) {
        this.#push(run, { type: 'interrupted', reason: 'stopped' });
      } else if (outcome.reason === 'aborted') {
        this.#push(run, { type: 'error', code: 'deadline', message: 'The answer took too long and was stopped.' });
      } else {
        console.error(JSON.stringify({ event: 'agent_turn_failed', detail: outcome.detail ?? 'unknown' }));
        this.#push(run, {
          type: 'error',
          code: 'provider_unavailable',
          message: 'The model did not answer. Try again.',
        });
      }
    } catch (error) {
      console.error(
        JSON.stringify({ event: 'agent_turn_crashed', error: error instanceof Error ? error.message : 'unknown' }),
      );
      this.#push(run, { type: 'error', code: 'failed', message: 'Something went wrong with this answer.' });
    } finally {
      run.done = true;
      run.agent = null;
      this.#active = null;
      this.#wake(run);
      await this.env.ADMISSION.getByName('global').release(permit);
    }
  }

  #push(run: Run, event: PublicAgentEvent): void {
    if (run.events.some(isTerminal)) return;
    run.events.push(event);
    this.#wake(run);
  }

  #wake(run: Run): void {
    for (const resolve of run.wake) resolve();
    run.wake.clear();
  }

  #forgetOldRuns(): void {
    const finished = [...this.#runs.values()].filter((run) => run.done);
    for (const run of finished.slice(0, Math.max(0, this.#runs.size - MAX_RUNS))) {
      this.#runs.delete(run.id);
      for (const [messageId, runId] of this.#runByMessageId)
        if (runId === run.id) this.#runByMessageId.delete(messageId);
    }
  }
}

/** The most recent messages, starting at a user message so no tool result is left without its call. */
function keepRecent(messages: AgentMessage[]): AgentMessage[] {
  const recent = messages.slice(-MAX_MESSAGES);
  const firstUser = recent.findIndex((message) => message.role === 'user');
  return firstUser === -1 ? [] : recent.slice(firstUser);
}
