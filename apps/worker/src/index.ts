import { drizzle } from 'drizzle-orm/d1';

import { AgentAdmission } from './agent/admission.ts';
import { ConversationAgent } from './agent/conversation.ts';
import { createApp } from './app.ts';
import { runIngestionTick } from './research/ingest.ts';

const app = createApp();

export { AgentAdmission, ConversationAgent };

export default {
  fetch: app.fetch,
  /** Cron wakes this about once a minute. Due work and leases live in D1, so a missed tick loses nothing. */
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runIngestionTick(drizzle(env.DB), (input, init) => fetch(input, init), Date.now(), crypto.randomUUID()).then(
        (result) => console.log(JSON.stringify({ event: 'ingestion_tick', ...result })),
        (error: unknown) =>
          console.error(
            JSON.stringify({
              event: 'ingestion_tick_failed',
              error: error instanceof Error ? error.message : 'unknown',
            }),
          ),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
