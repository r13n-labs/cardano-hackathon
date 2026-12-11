import { describe, expect, it } from 'vitest';

import { AssetRefSchema, assetNameText, assetUnit, LOVELACE, parseAssetUnit } from '../src/asset.ts';

const POLICY = 'f66d78b4a3cb3d37afa0ec36461e51ecbde00f26c8f0a68f94b69880';

describe('asset units', () => {
  it('round-trips lovelace and native assets', () => {
    expect(parseAssetUnit(LOVELACE)).toBe(LOVELACE);
    const asset = { policyId: POLICY, assetNameHex: '69555344' };
    expect(parseAssetUnit(assetUnit(asset))).toEqual(asset);
    expect(parseAssetUnit(POLICY)).toEqual({ policyId: POLICY, assetNameHex: '' });
  });

  it('rejects malformed units', () => {
    expect(() => parseAssetUnit('ada')).toThrow();
    expect(() => parseAssetUnit(`${POLICY}abc`)).toThrow();
    expect(() => parseAssetUnit(`${POLICY}${'00'.repeat(33)}`)).toThrow();
  });

  it('validates references strictly', () => {
    expect(AssetRefSchema.safeParse({ policyId: POLICY, assetNameHex: '' }).success).toBe(true);
    expect(AssetRefSchema.safeParse({ policyId: POLICY.toUpperCase(), assetNameHex: '' }).success).toBe(false);
    expect(AssetRefSchema.safeParse({ policyId: POLICY, assetNameHex: '', extra: 1 }).success).toBe(false);
  });
});

describe('assetNameText', () => {
  it('decodes printable UTF-8 names only', () => {
    expect(assetNameText('69555344')).toBe('iUSD');
    expect(assetNameText('')).toBeNull();
    expect(assetNameText('000de140')).toBeNull();
    expect(assetNameText('ff')).toBeNull();
  });
});
