import { Hono } from 'hono';

import type { AppEnv } from '../app.ts';
import { chainError, chainReaderFor, holdingsTarget } from '../chain.ts';
import { decodeConfig } from '../config.ts';

export function createPortfolioRoutes() {
  const routes = new Hono<AppEnv>();

  /** Balances of a payment address, or of a whole wallet account given its stake address. Read-only. */
  routes.get('/:target', async (c) => {
    const config = decodeConfig(c.env);
    const target = holdingsTarget(c.req.param('target'), config);
    try {
      const holdings = await chainReaderFor(config).holdings(target, c.req.raw.signal);
      return c.json({ holdings });
    } catch (error) {
      throw chainError(error);
    }
  });

  return routes;
}
