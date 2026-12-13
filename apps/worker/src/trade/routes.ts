import { minimumReceived } from '@ch/adapters/amm';
import {
  BATCHER_FEE_LOVELACE,
  encodeSwapExactIn,
  ORDER_DEPOSIT_LOVELACE,
  orderAddress,
  orderValue,
} from '@ch/adapters/minswap/build';
import {
  encodeSundaeSwap,
  SUNDAE_ORDER_DEPOSIT_LOVELACE,
  SUNDAE_SERVICE_BUDGET_LOVELACE,
  sundaeOrderAddress,
  sundaeOrderValue,
} from '@ch/adapters/sundae/build';
import { adaPerToken, quoteVenue, type Side, type VenuePool } from '@ch/adapters/venue';
import { ADA_DECIMALS, AmountError, formatRawAmount, parseDecimalAmount } from '@ch/domain/amount';
import { AppError } from '@ch/domain/errors';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../app.ts';
import { decodeConfig } from '../config.ts';
import { type WalletAddress, walletAddress } from '../wallet-address.ts';
import { readOpenOrders, readPool, shownPools, type TradeChainDeps } from './chain.ts';
import { readTradeHistory } from './history.ts';
import { MIN_ADA, MIN_TOKEN, PAIR } from './pair.ts';
import { readOrderProgress } from './progress.ts';

const Amount = z.string().trim().max(24);

const SwapBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('market'),
    address: z.string(),
    venue: z.enum(['minswap', 'sundae']),
    side: z.enum(['buy', 'sell']),
    amount: Amount,
    slippagePct: z.number().min(0.1).max(20),
  }),
  z.strictObject({
    kind: z.literal('limit'),
    address: z.string(),
    // Minswap orders can wait for their price; Sundae's basic orders are for filling now.
    venue: z.literal('minswap'),
    side: z.enum(['buy', 'sell']),
    amount: Amount,
    /** ADA per token. */
    limitPrice: Amount,
  }),
]);

const CancelBody = z.strictObject({ address: z.string(), order: z.string().regex(/^[0-9a-f]{64}#\d{1,4}$/) });

const ProgressQuery = z.object({ address: z.string(), tx: z.string().regex(/^[0-9a-f]{64}$/) });

const Hex = (maxBytes: number) =>
  z
    .string()
    .max(maxBytes * 2)
    .regex(/^(?:[0-9a-f]{2})+$/i);
export const SubmitBody = z.strictObject({ tx: Hex(16_384), witnessSet: Hex(8_192) });

/** Manual trading on preprod. The Worker prices and builds; only the user's wallet can sign, so it never holds funds. */
export function createTradeRoutes() {
  const routes = new Hono<AppEnv>();

  routes.use(async (c, next) => {
    if (decodeConfig(c.env).network !== 'preprod') {
      throw new AppError('unavailable', 'Trading runs on the preprod test network only.');
    }
    await next();
  });

  routes.get('/market', async (c) => {
    // Building a transaction needs Mesh, which is slow to load once per isolate. Start now, while the user is typing.
    c.executionCtx.waitUntil(import('./mesh.ts'));
    const pools = await shownPools(chainDeps(c.env));
    c.header('cache-control', 'public, max-age=10');
    return c.json({
      pair: { base: PAIR.symbol, quote: 'ADA', unit: PAIR.unit, decimals: PAIR.decimals },
      network: 'preprod',
      readAt: new Date().toISOString(),
      venues: { minswap: poolSummary(pools.minswap), sundae: poolSummary(pools.sundae) },
    });
  });

  routes.post('/swap', async (c) => {
    const body = parse(SwapBody, await c.req.json().catch(() => undefined), 'Check the amount, price and exchange.');
    const deps = chainDeps(c.env);
    const me = walletAddress(body.address);
    const amountIn = amount(body.amount);
    const smallest = body.side === 'buy' ? MIN_ADA : MIN_TOKEN;
    if (amountIn < smallest) {
      const unit = body.side === 'buy' ? 'ADA' : PAIR.symbol;
      throw new AppError('invalid_request', `The smallest trade is ${formatRawAmount(smallest, 6)} ${unit}.`);
    }
    const pool = await readPool(deps, body.venue);
    const quote = quoted(pool, body.side, amountIn);
    const minimum =
      body.kind === 'market'
        ? minimumReceived(quote.amountOut, BigInt(Math.round(body.slippagePct * 100)))
        : limitMinimum(body.side, amountIn, amount(body.limitPrice));
    if (minimum <= 0n) throw new AppError('invalid_request', 'That trade is too small to return anything.');

    const { buildOrder } = await import('./mesh.ts');
    const built = await buildOrder(
      body.address,
      orderFor(pool, body.side, body.kind, amountIn, minimum, me),
      deps.koiosToken,
    );
    const overhead =
      body.venue === 'minswap'
        ? { fee: BATCHER_FEE_LOVELACE, deposit: ORDER_DEPOSIT_LOVELACE }
        : { fee: SUNDAE_SERVICE_BUDGET_LOVELACE, deposit: SUNDAE_ORDER_DEPOSIT_LOVELACE };
    const [paySymbol, receiveSymbol] = body.side === 'buy' ? ['ADA', PAIR.symbol] : [PAIR.symbol, 'ADA'];
    return c.json({
      tx: built.tx,
      txHash: built.txHash,
      review: {
        venue: body.venue,
        side: body.side,
        kind: body.kind,
        pay: { symbol: paySymbol, amount: formatRawAmount(amountIn, 6) },
        // What the pool would return now. A limit order waits, so it only promises its minimum.
        expected:
          body.kind === 'market' ? { symbol: receiveSymbol, amount: formatRawAmount(quote.amountOut, 6) } : null,
        minimumReceived: { symbol: receiveSymbol, amount: formatRawAmount(minimum, 6) },
        priceImpactPct: Number(quote.priceImpactBps) / 100,
        exchangeFeeAda: formatRawAmount(overhead.fee, ADA_DECIMALS),
        depositAda: formatRawAmount(overhead.deposit, ADA_DECIMALS),
        networkFeeAda: formatRawAmount(built.feeLovelace, ADA_DECIMALS),
      },
    });
  });

  routes.get('/orders', async (c) => {
    const me = walletAddress(c.req.query('address') ?? '');
    const orders = await readOpenOrders(chainDeps(c.env), {
      paymentKeyHash: me.paymentCredential.hash,
      stakeKeyHash: me.stakeCredential?.hash ?? null,
    });
    return c.json({
      orders: orders.map(({ amountIn, minimumReceived: minimum, ...order }) => {
        const [paySymbol, receiveSymbol] = order.side === 'buy' ? ['ADA', PAIR.symbol] : [PAIR.symbol, 'ADA'];
        const [ada, token] = order.side === 'buy' ? [amountIn, minimum] : [minimum, amountIn];
        return {
          ...order,
          pay: { symbol: paySymbol, amount: formatRawAmount(amountIn, 6) },
          minimumReceived: { symbol: receiveSymbol, amount: formatRawAmount(minimum, 6) },
          /** ADA per token at the order's own terms. */
          price: token === 0n ? null : Number(ada) / Number(token),
        };
      }),
    });
  });

  /** The wallet's past trades, newest first. */
  routes.get('/history', async (c) => {
    const address = c.req.query('address') ?? '';
    const { paymentCredential } = walletAddress(address);
    const trades = await readTradeHistory(chainDeps(c.env), { address, paymentKeyHash: paymentCredential.hash });
    return c.json({
      trades: trades.map(({ offered, lovelace, token, ...trade }) => ({
        ...trade,
        paid: { symbol: trade.side === 'buy' ? 'ADA' : PAIR.symbol, amount: formatRawAmount(offered, 6) },
        ada: formatRawAmount(lovelace, ADA_DECIMALS),
        token: token === 0n ? null : { symbol: PAIR.symbol, amount: formatRawAmount(token, PAIR.decimals) },
      })),
    });
  });

  /** Where one order has got to, for the page to follow it from sent to settled. */
  routes.get('/progress', async (c) => {
    const { address, tx } = parse(ProgressQuery, c.req.query(), 'That is not an order.');
    const { paymentCredential } = walletAddress(address);
    const progress = await readOrderProgress(chainDeps(c.env), {
      txHash: tx,
      address,
      paymentKeyHash: paymentCredential.hash,
    });
    if (progress.stage === 'sent' || progress.stage === 'placed') return c.json(progress);
    return c.json({
      stage: progress.stage,
      txHash: progress.txHash,
      ada: formatRawAmount(progress.lovelace, ADA_DECIMALS),
      token:
        progress.token === 0n ? null : { symbol: PAIR.symbol, amount: formatRawAmount(progress.token, PAIR.decimals) },
    });
  });

  routes.post('/cancel', async (c) => {
    const body = parse(CancelBody, await c.req.json().catch(() => undefined), 'That is not an order.');
    const me = walletAddress(body.address);
    const [txHash = '', index = ''] = body.order.split('#');
    const { buildCancel } = await import('./mesh.ts');
    const built = await buildCancel(
      body.address,
      me.paymentCredential.hash,
      { txHash, outputIndex: Number(index) },
      chainDeps(c.env).koiosToken,
    );
    return c.json({
      tx: built.tx,
      txHash: built.txHash,
      networkFeeAda: formatRawAmount(built.feeLovelace, ADA_DECIMALS),
    });
  });

  routes.post('/submit', async (c) => {
    const body = parse(SubmitBody, await c.req.json().catch(() => undefined), 'That is not a signed transaction.');
    const { submitSigned } = await import('./mesh.ts');
    return c.json({ txHash: await submitSigned(body.tx, body.witnessSet, chainDeps(c.env).koiosToken) });
  });

  return routes;
}

function orderFor(
  pool: VenuePool,
  side: Side,
  kind: 'market' | 'limit',
  amountIn: bigint,
  minimum: bigint,
  me: WalletAddress,
) {
  const owner = me.paymentCredential.hash;
  const stake = me.stakeCredential?.hash ?? null;
  const offer = { unit: side === 'buy' ? 'lovelace' : PAIR.unit, quantity: amountIn };
  if (pool.venue === 'sundae') {
    const want = { unit: side === 'buy' ? PAIR.unit : 'lovelace', quantity: minimum };
    return {
      address: sundaeOrderAddress(stake),
      value: sundaeOrderValue(offer),
      datum: encodeSundaeSwap({ owner, destination: me, offer, minimumReceived: want }),
    };
  }
  if (!pool.lpAsset) throw new AppError('unavailable', 'That pool cannot take orders right now.');
  return {
    address: orderAddress(stake, 'preprod'),
    value: orderValue(offer),
    datum: encodeSwapExactIn({
      owner,
      successReceiver: me,
      refundReceiver: me,
      lpAsset: pool.lpAsset,
      direction: side === 'buy' ? 'a_to_b' : 'b_to_a',
      amountIn,
      minimumReceived: minimum,
      onUnmet: kind === 'limit' ? 'pending' : 'kill',
    }),
  };
}

/** What a limit order must return: its price applied to the whole amount, rounded in the trader's favour. */
export function limitMinimum(side: Side, amountIn: bigint, priceMicroAda: bigint): bigint {
  if (priceMicroAda <= 0n) throw new AppError('invalid_request', 'Set a price above zero.');
  const unit = 1_000_000n;
  return side === 'buy'
    ? (amountIn * unit + priceMicroAda - 1n) / priceMicroAda
    : (amountIn * priceMicroAda + unit - 1n) / unit;
}

function quoted(pool: VenuePool, side: Side, amountIn: bigint) {
  try {
    return quoteVenue(pool, side, amountIn);
  } catch (cause) {
    if (cause instanceof RangeError) {
      throw new AppError('conflict', 'The pool does not hold enough to fill that trade.', { cause });
    }
    throw cause;
  }
}

function amount(text: string): bigint {
  try {
    return parseDecimalAmount(text, 6);
  } catch (cause) {
    if (cause instanceof AmountError) {
      throw new AppError('invalid_request', 'Enter a plain number with up to 6 decimal places.', { cause });
    }
    throw cause;
  }
}

function parse<T>(schema: z.ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError('invalid_request', message);
  return result.data;
}

function poolSummary(pool: VenuePool | null) {
  if (!pool) return null;
  return {
    adaPerToken: adaPerToken(pool),
    feePct: Number(pool.feeBps) / 100,
    reserveAda: formatRawAmount(pool.reserveAda, ADA_DECIMALS),
    reserveToken: formatRawAmount(pool.reserveToken, PAIR.decimals),
    /** Set when the pool trades at one price whatever its reserves. */
    fixedPrice: pool.fixedTokenPerAda !== undefined,
  };
}

export function chainDeps(env: Env): TradeChainDeps {
  return { fetchFn: (input, init) => fetch(input, init), koiosToken: decodeConfig(env).koiosToken };
}
