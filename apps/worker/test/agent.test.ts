import { env, exports } from 'cloudflare:workers';
import type { PublicAgentEvent } from '@harness/agent-runtime/events';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app.ts';
import { ConfigError, decodeAgentConfig } from '../src/config.ts';

const ORIGIN = 'https://harness.test';

async function newConversation(): Promise<string> {
  const response = await exports.default.fetch(`${ORIGIN}/api/agent/conversations`, { method: 'POST' });
  expect(response.status).toBe(201);
  return (await response.json<{ conversationId: string }>()).conversationId;
}

function ask(conversationId: string, text: string, messageId = crypto.randomUUID()): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}/api/agent/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId, text }),
  });
}

async function readEvents(conversationId: string, runId: string): Promise<PublicAgentEvent[]> {
  const response = await exports.default.fetch(
    `${ORIGIN}/api/agent/conversations/${conversationId}/runs/${runId}/events`,
  );
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  const text = await response.text();
  return text
    .split('\n\n')
    .flatMap((block) => block.split('\n').filter((line) => line.startsWith('data: ')))
    .map((line) => JSON.parse(line.slice('data: '.length)));
}

describe('agent chat', () => {
  it('answers a question with a research tool and streams the answer', async () => {
    const conversationId = await newConversation();
    const response = await ask(conversationId, 'Which Cardano DEX is largest?');
    expect(response.status).toBe(202);
    const { runId } = await response.json<{ runId: string }>();
    const events = await readEvents(conversationId, runId);
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool_started', name: 'list_protocols' }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool_completed', isError: false }));
    const text = events.flatMap((event) => (event.type === 'text_delta' ? [event.delta] : [])).join('');
    expect(text).toBe('Minswap is the largest Cardano DEX in the snapshot.');
    expect(events.at(-1)).toEqual({ type: 'settled' });
  });

  it('returns the same run for a repeated message id', async () => {
    const conversationId = await newConversation();
    const messageId = crypto.randomUUID();
    const first = await (await ask(conversationId, 'Hi', messageId)).json<{ runId: string }>();
    await readEvents(conversationId, first.runId);
    const again = await (await ask(conversationId, 'Hi', messageId)).json<{ runId: string }>();
    expect(again.runId).toBe(first.runId);
  });

  it('replays events after a given event id', async () => {
    const conversationId = await newConversation();
    const { runId } = await (await ask(conversationId, 'Largest DEX?')).json<{ runId: string }>();
    const all = await readEvents(conversationId, runId);
    const resumed = await exports.default.fetch(
      `${ORIGIN}/api/agent/conversations/${conversationId}/runs/${runId}/events`,
      { headers: { 'last-event-id': String(all.length - 1) } },
    );
    const tail = (await resumed.text()).split('\n\n').filter((block) => block.includes('data: '));
    expect(tail).toHaveLength(1);
  });

  it('rejects bad input and unknown runs', async () => {
    const conversationId = await newConversation();
    expect((await ask(conversationId, '')).status).toBe(400);
    expect((await ask('not-a-uuid', 'hello')).status).toBe(400);
    const missing = await exports.default.fetch(
      `${ORIGIN}/api/agent/conversations/${conversationId}/runs/${crypto.randomUUID()}/events`,
    );
    expect(missing.status).toBe(404);
  });

  it('rate-limits a client and says when to retry', async () => {
    const app = createApp();
    const limited = { ...env, AGENT_GUEST_TURNS_PER_15_MIN: '1' };
    const conversationId = crypto.randomUUID();
    const send = () =>
      app.request(
        `/api/agent/conversations/${conversationId}/messages`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
          body: JSON.stringify({ messageId: crypto.randomUUID(), text: 'hello' }),
        },
        limited,
      );
    const first = await send();
    expect(first.status).toBe(202);
    const { runId } = await first.json<{ runId: string }>();
    await readEvents(conversationId, runId);
    const second = await send();
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(await second.json()).toMatchObject({ error: { code: 'rate_limited' } });
  });

  it('has no model, and so reports chat unavailable, when no provider key is configured', () => {
    const base = { ...env, PI_PROVIDER: 'openrouter', PI_MODEL_ID: 'openrouter/free' };
    expect(decodeAgentConfig({ ...base, OPENROUTER_API_KEY: '' }).model).toBeNull();
    expect(decodeAgentConfig({ ...base, OPENROUTER_API_KEY: 'sk-test' }).model).toEqual({
      provider: 'openrouter',
      modelId: 'openrouter/free',
      apiKey: 'sk-test',
    });
    expect(() => decodeAgentConfig({ ...base, AGENT_MAX_ACTIVE_RUNS: '0' })).toThrow(ConfigError);
  });
});
