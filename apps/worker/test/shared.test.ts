import { describe, expect, it } from 'vitest';

import { clientKey } from '../src/client.ts';
import { remember } from '../src/remember.ts';

const from = (ip?: string) => clientKey(new Headers(ip ? { 'cf-connecting-ip': ip } : {}));

describe('clientKey', () => {
  it('counts an IPv4 address on its own', () => {
    expect(from('203.0.113.7')).toBe('203.0.113.7');
    expect(from()).toBe('local');
  });

  it('counts every address of one IPv6 network together', () => {
    const key = from('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(from('2001:0db8:0001:0002::1')).toBe(key);
    expect(from('2001:db8:1:3::1')).not.toBe(key);
    expect(from('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });
});

describe('remember', () => {
  it('reads once within the time limit, and again after a result it was told not to keep', async () => {
    let reads = 0;
    const read = remember(60_000, async (step: number) => (reads += step));
    expect([await read(1), await read(1)]).toEqual([1, 1]);
    const partial = remember(
      60_000,
      async () => (reads += 1),
      () => false,
    );
    expect([await partial(0), await partial(0)]).toEqual([2, 3]);
  });

  it('does not keep a failure', async () => {
    let fail = true;
    const read = remember(60_000, async () => {
      if (fail) throw new Error('busy');
      return 'ok';
    });
    await expect(read(0)).rejects.toThrow('busy');
    fail = false;
    expect(await read(0)).toBe('ok');
  });
});
