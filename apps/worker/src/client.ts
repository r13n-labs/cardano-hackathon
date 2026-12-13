/**
 * Who a request counts against in a rate limit. One IPv6 subscriber holds a whole /64, so counting single IPv6
 * addresses would let them start over as often as they like.
 */
export function clientKey(headers: { get(name: string): string | null }): string {
  const ip = headers.get('cf-connecting-ip') ?? 'local';
  if (!ip.includes(':')) return ip;
  const [head = ''] = ip.split('::');
  const groups = head.split(':').slice(0, 4);
  return `${Array.from({ length: 4 }, (_, i) => Number.parseInt(groups[i] || '0', 16).toString(16)).join(':')}::/64`;
}
