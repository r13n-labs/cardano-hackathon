import { z } from 'zod';

/** Plutus data in the JSON form that Koios and Ogmios return for inline datums. */
export type PlutusJson =
  | { bytes: string }
  | { int: number | string }
  | { list: PlutusJson[] }
  | { constructor: number; fields: PlutusJson[] };

export const PlutusJsonSchema: z.ZodType<PlutusJson> = z.lazy(() =>
  z.union([
    z.strictObject({ bytes: z.string().regex(/^(?:[0-9a-f]{2})*$/) }),
    z.strictObject({ int: z.union([z.number(), z.string().regex(/^-?\d+$/)]) }),
    z.strictObject({ list: z.array(PlutusJsonSchema) }),
    z.strictObject({ constructor: z.number().int().min(0), fields: z.array(PlutusJsonSchema) }),
  ]),
);

type Constr = { constructor: number; fields: PlutusJson[] };

/** Narrows to a constructor; checking `fields` is needed because every object has a `constructor` property. */
export function isConstr(data: PlutusJson | undefined): data is Constr {
  return data !== undefined && 'fields' in data;
}

export class DatumError extends Error {
  override name = 'DatumError';
}

export function asConstr(data: PlutusJson | undefined, index: number, fieldCount: number, what: string) {
  if (!isConstr(data) || data.constructor !== index) {
    throw new DatumError(`${what}: expected constructor ${index}.`);
  }
  if (data.fields.length !== fieldCount) {
    throw new DatumError(`${what}: expected ${fieldCount} fields, found ${data.fields.length}.`);
  }
  return data.fields;
}

export function asBytes(data: PlutusJson | undefined, what: string): string {
  if (!data || !('bytes' in data)) throw new DatumError(`${what}: expected bytes.`);
  return data.bytes;
}

export function asBigInt(data: PlutusJson | undefined, what: string): bigint {
  if (!data || !('int' in data)) throw new DatumError(`${what}: expected an integer.`);
  return BigInt(data.int);
}
