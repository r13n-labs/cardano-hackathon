import { z } from 'zod';

export const LOVELACE = 'lovelace';

export const PolicyIdSchema = z.string().regex(/^[0-9a-f]{56}$/, 'policy id: 56 lowercase hex characters');

export const AssetNameHexSchema = z.string().regex(/^(?:[0-9a-f]{2}){0,32}$/, 'asset name: up to 32 bytes of hex');

export const AssetRefSchema = z.union([
  z.literal(LOVELACE),
  z.strictObject({ policyId: PolicyIdSchema, assetNameHex: AssetNameHexSchema }),
]);

export type AssetRef = z.infer<typeof AssetRefSchema>;

const UNIT = /^([0-9a-f]{56})((?:[0-9a-f]{2}){0,32})$/;

/** The chain's single-string asset id: `lovelace`, or the policy id followed by the hex asset name. */
export function assetUnit(asset: AssetRef): string {
  return asset === LOVELACE ? LOVELACE : `${asset.policyId}${asset.assetNameHex}`;
}

export function parseAssetUnit(unit: string): AssetRef {
  if (unit === LOVELACE) return LOVELACE;
  const match = UNIT.exec(unit.toLowerCase());
  if (!match?.[1] || match[2] === undefined) throw new Error(`Not an asset unit: ${unit}`);
  return { policyId: match[1], assetNameHex: match[2] };
}

/** The asset name as text when it is printable UTF-8, otherwise null (many names are raw bytes). */
export function assetNameText(assetNameHex: string): string | null {
  if (assetNameHex.length === 0 || !AssetNameHexSchema.safeParse(assetNameHex).success) return null;
  try {
    // decodeURIComponent is a strict UTF-8 decoder: invalid byte sequences throw.
    const text = decodeURIComponent(assetNameHex.replace(/../g, '%$&'));
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
    return /[\u0000-\u001f\u007f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}
