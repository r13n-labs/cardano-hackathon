import { ORDER_REDEEMER, ORDER_SCRIPT_REFERENCE, receiverFromAddress } from '@ch/adapters/minswap/build';
import { MINSWAP_V2_PREPROD } from '@ch/adapters/minswap/pool';
import type { PlutusJson } from '@ch/adapters/plutus-json';
import { addWalletWitnesses, WitnessError } from '@ch/cardano/witness';
import { AppError } from '@ch/domain/errors';
import { guard, KoiosProvider, output, resolveTxHash, spend, TxBuilder, type UTxO } from '@meshsdk/core';
import { z } from 'zod';

// The only module that loads Mesh. Routes import it on demand, so the rest of the Worker never pays for it.

export interface UnsignedTx {
  tx: string;
  txHash: string;
  feeLovelace: bigint;
}

interface OrderOutput {
  address: string;
  value: { unit: string; quantity: bigint }[];
  datum: PlutusJson;
}

/** Mesh's Koios client, plus the one Blockfrost path the vault code reads: the latest block, for its time. */
class Provider extends KoiosProvider {
  override async get(url: string): Promise<unknown> {
    if (url !== 'blocks/latest') return super.get(url);
    const [tip] = z.tuple([z.object({ block_time: z.number() })]).parse(await super.get('tip'));
    return { time: tip.block_time };
  }
}

export function provider(token: string | undefined): KoiosProvider {
  return token ? new Provider('preprod', token) : new Provider('preprod');
}

/** A payment from the user's wallet to a DEX order script. Unsigned: only their wallet can send it. */
export async function buildOrder(payer: string, order: OrderOutput, koiosToken?: string): Promise<UnsignedTx> {
  return build(() =>
    new TxBuilder({ network: 'preprod', provider: provider(koiosToken) }).build(
      [
        output({
          address: order.address,
          value: order.value.map(({ unit, quantity }) => ({ unit, quantity: quantity.toString() })),
          datum: { type: 'inline', data: { type: 'JSON', content: order.datum } },
        }),
      ],
      { payer },
    ),
  );
}

/** Takes an open Minswap order back to the wallet that placed it. The order script demands that wallet's signature. */
export async function buildCancel(
  payer: string,
  ownerKeyHash: string,
  order: { txHash: string; outputIndex: number },
  koiosToken?: string,
): Promise<UnsignedTx> {
  const chain = provider(koiosToken);
  const utxo = await findUtxo(chain, order);
  if (!utxo) throw orderGone();
  const holder = receiverFromAddress(utxo.output.address).paymentCredential;
  if (holder.hash !== MINSWAP_V2_PREPROD.orderScriptHash) throw orderGone();
  const reference = await findUtxo(chain, ORDER_SCRIPT_REFERENCE);
  if (!reference) throw new AppError('unavailable', 'Orders cannot be cancelled right now. Try again shortly.');
  // Mesh takes the datum itself or its hash, not both.
  const { dataHash: _hash, ...orderOutput } = utxo.output;
  return build(() =>
    new TxBuilder({ network: 'preprod', provider: chain }).build(
      [
        spend.plutus({
          utxo: { ...utxo, output: orderOutput },
          script: { reference },
          redeemer: { data: { type: 'JSON', content: { constructor: ORDER_REDEEMER.cancelByOwner, fields: [] } } },
        }),
        guard.pubKey({ keyHash: ownerKeyHash }),
      ],
      { payer },
    ),
  );
}

export function txHashOf(tx: string): string {
  try {
    return resolveTxHash(tx);
  } catch (cause) {
    throw new AppError('invalid_request', 'That transaction could not be read.', { cause });
  }
}

/** Adds the wallet's signature and submits. The body is never changed, so this sends exactly what the user signed. */
export async function submitSigned(tx: string, witnessSet: string, koiosToken?: string): Promise<string> {
  let signed: string;
  let txHash: string;
  try {
    txHash = resolveTxHash(tx);
    signed = await addWalletWitnesses(tx, witnessSet, txHash);
  } catch (error) {
    const message = error instanceof WitnessError ? error.message : 'That transaction could not be read.';
    throw new AppError('invalid_request', message, { cause: error });
  }
  try {
    await provider(koiosToken).submitTx(signed);
  } catch (cause) {
    throw submitError(cause);
  }
  return txHash;
}

async function findUtxo(chain: KoiosProvider, ref: { txHash: string; outputIndex: number }): Promise<UTxO | undefined> {
  const utxos = await chain.fetchUTxOs(ref.txHash, ref.outputIndex).catch(() => []);
  return utxos.find((utxo) => utxo.input.outputIndex === ref.outputIndex);
}

const TRADE_FUNDS =
  'This wallet does not hold enough for the trade plus about 5 ADA for the exchange fee, deposit and network fee.';

/** Runs a Mesh build and turns its failures into errors a user can act on. */
export async function build(
  run: () => Promise<{ tx: string; txHash: string; fee: unknown }>,
  needsFunds = TRADE_FUNDS,
): Promise<UnsignedTx> {
  try {
    const built = await run();
    return { tx: built.tx, txHash: built.txHash, feeLovelace: BigInt(String(built.fee)) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (code === 'INSUFFICIENT_FUNDS') {
      throw new AppError('invalid_request', needsFunds, { cause: error });
    }
    if (code === 'EVALUATION_FAILED') throw orderGone(error);
    throw new AppError('provider_unavailable', 'The transaction could not be prepared. Try again shortly.', {
      cause: error,
    });
  }
}

function orderGone(cause?: unknown): AppError {
  return new AppError('conflict', 'That order is no longer open: it was filled, cancelled or is not yours.', { cause });
}

function submitError(cause: unknown): AppError {
  const text = cause instanceof Error ? cause.message : String(cause);
  console.warn(JSON.stringify({ event: 'trade_submit_rejected', error: text.slice(0, 500) }));
  return /BadInputs|already been spent|All inputs are spent|ValueNotConserved|unknown.{0,20}input/i.test(text)
    ? new AppError(
        'conflict',
        "Your wallet's last transaction is still settling, so this one was out of date. Wait a few seconds and try again.",
        { cause },
      )
    : new AppError('conflict', 'The network rejected the transaction. Nothing was spent.', { cause });
}
