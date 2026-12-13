import { AppError } from '@ch/domain/errors';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../app.ts';
import { clientKey } from '../client.ts';
import { decodeAgentConfig } from '../config.ts';

const Id = z.uuid();
const MessageBody = z.strictObject({ messageId: Id, text: z.string().trim().min(1).max(2_000) });

export function createAgentRoutes() {
  const routes = new Hono<AppEnv>();

  routes.post('/conversations', (c) => c.json({ conversationId: crypto.randomUUID() }, 201));

  routes.post('/conversations/:id/messages', async (c) => {
    const conversationId = parseId(c.req.param('id'));
    const body = MessageBody.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success)
      throw new AppError('invalid_request', 'A message needs an id and 1 to 2,000 characters of text.');
    const config = decodeAgentConfig(c.env);
    const admission = c.env.ADMISSION.getByName('global');
    const admitted = await admission.admit(
      clientKey(c.req.raw.headers),
      { turnsPerWindow: config.guestTurnsPer15Min, maxActiveRuns: config.maxActiveRuns },
      Date.now(),
    );
    if (!admitted.ok) {
      throw new AppError(
        admitted.code,
        admitted.code === 'rate_limited'
          ? 'Too many questions for now. Please wait a little.'
          : 'The assistant is busy. Please try again shortly.',
        { retryAfterSeconds: admitted.retryAfterSeconds },
      );
    }
    const started = await c.env.CONVERSATIONS.getByName(conversationId).startTurn({
      messageId: body.data.messageId,
      text: body.data.text,
      permit: admitted.permit,
    });
    if (!started.ok || !started.started) await admission.release(admitted.permit);
    if (!started.ok) throw new AppError(started.code, started.message);
    return c.json({ runId: started.runId }, 202);
  });

  routes.get('/conversations/:id/runs/:runId/events', async (c) => {
    const conversationId = parseId(c.req.param('id'));
    const runId = parseId(c.req.param('runId'));
    const afterId = Number.parseInt(c.req.header('last-event-id') ?? '0', 10);
    const stream = await c.env.CONVERSATIONS.getByName(conversationId).events(
      runId,
      Number.isFinite(afterId) ? afterId : 0,
    );
    if (!stream) throw new AppError('not_found', 'That answer is no longer available.');
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
    });
  });

  routes.post('/conversations/:id/runs/:runId/stop', async (c) => {
    const stopped = await c.env.CONVERSATIONS.getByName(parseId(c.req.param('id'))).stop(parseId(c.req.param('runId')));
    if (!stopped) throw new AppError('not_found', 'That answer has already finished.');
    return c.body(null, 204);
  });

  return routes;
}

function parseId(value: string): string {
  const parsed = Id.safeParse(value);
  if (!parsed.success) throw new AppError('invalid_request', 'Unknown conversation.');
  return parsed.data;
}
