import { AppError } from '@ch/domain/errors';
import { drizzle } from 'drizzle-orm/d1';
import { Hono } from 'hono';

import { createAgentRoutes } from './agent/routes.ts';
import { clientKey } from './client.ts';
import { ConfigError, decodeConfig } from './config.ts';
import { createKeeperRoutes } from './keeper/routes.ts';
import { createPortfolioRoutes } from './portfolio/routes.ts';
import { remember } from './remember.ts';
import { createResearchRoutes } from './research/routes.ts';
import type { TradeChainDeps } from './trade/chain.ts';
import { createTradeRoutes } from './trade/routes.ts';
import { readDemoVault } from './vault/demo.ts';

export interface AppEnv {
  Bindings: Env;
  Variables: { requestId: string };
}

const demoVault = remember(60_000, (deps: TradeChainDeps) => readDemoVault(deps, Date.now()));

export function createApp() {
  const app = new Hono<AppEnv>().basePath('/api');

  app.use(async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set('requestId', requestId);
    await next();
    c.header('x-request-id', requestId);
    c.header('x-content-type-options', 'nosniff');
    if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
  });

  app.onError((error, c) => errorResponse(error, c.get('requestId')));
  app.notFound(() => errorResponse(new AppError('not_found', 'No such endpoint.'), undefined));

  app.get('/health', async (c) => {
    const config = decodeConfig(c.env);
    const database = await drizzle(c.env.DB)
      .run('select 1')
      .then(
        () => 'ok' as const,
        () => 'unavailable' as const,
      );
    return c.json({ ok: database === 'ok', service: 'cardano-hackathon', network: config.network, database });
  });

  app.route('/research', createResearchRoutes());
  app.route('/portfolio', createPortfolioRoutes());
  // Each of these reads the chain or builds a transaction, through providers that limit this whole site at once.
  app.on('POST', ['/trade/*', '/keeper/*'], async (c, next) => {
    const { success } = await c.env.CHAIN_LIMITER.limit({ key: clientKey(c.req.raw.headers) });
    if (!success) throw new AppError('rate_limited', 'Too many requests. Wait a minute and try again.');
    await next();
  });
  app.route('/trade', createTradeRoutes());
  app.route('/keeper', createKeeperRoutes());
  app.get('/vault/demo', async (c) => {
    const { network, koiosToken } = decodeConfig(c.env);
    if (network !== 'preprod') throw new AppError('not_found', 'The demo vault is on the preprod test network.');
    const vault = await demoVault({ fetchFn: (input, init) => fetch(input, init), koiosToken });
    c.header('cache-control', 'public, max-age=60');
    return c.json(vault);
  });
  app.route('/agent', createAgentRoutes());
  return app;
}

/** The error envelope every endpoint uses. Only AppError messages reach the client; anything else is generic. */
function errorResponse(error: unknown, requestId: string | undefined): Response {
  let appError: AppError;
  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof ConfigError) {
    console.error(JSON.stringify({ event: 'config_invalid', keys: error.keys, requestId }));
    appError = new AppError('unavailable', 'This service is not available right now.');
  } else {
    console.error(
      JSON.stringify({ event: 'unhandled', error: error instanceof Error ? error.message : 'unknown', requestId }),
    );
    appError = new AppError('internal', 'Something went wrong.');
  }
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (appError.retryAfterSeconds !== undefined) headers.set('retry-after', String(appError.retryAfterSeconds));
  return Response.json(
    {
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: appError.retryAfterSeconds }),
      },
    },
    { status: appError.status, headers },
  );
}
