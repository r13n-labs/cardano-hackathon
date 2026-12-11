/**
 * Cardano wallets the connect panel knows by name. `keys` are the names each one injects into `window.cardano`
 * (CIP-30); `logo` is the wallet's own icon, served from `public/wallets`; `url` is its official site.
 */
export interface KnownWallet {
  id: string;
  name: string;
  keys: readonly string[];
  logo: string;
  url: string;
  domain: string;
}

export const KNOWN_WALLETS: readonly KnownWallet[] = [
  {
    id: 'lace',
    name: 'Lace',
    keys: ['lace'],
    logo: '/wallets/lace.png',
    url: 'https://www.lace.io/',
    domain: 'lace.io',
  },
  {
    id: 'eternl',
    name: 'Eternl',
    keys: ['eternl'],
    logo: '/wallets/eternl.png',
    url: 'https://eternl.io/',
    domain: 'eternl.io',
  },
  {
    id: 'vespr',
    name: 'VESPR',
    keys: ['vespr'],
    logo: '/wallets/vespr.png',
    url: 'https://vespr.xyz/',
    domain: 'vespr.xyz',
  },
  {
    id: 'yoroi',
    name: 'Yoroi',
    keys: ['yoroi'],
    logo: '/wallets/yoroi.png',
    url: 'https://yoroi-wallet.com/',
    domain: 'yoroi-wallet.com',
  },
  {
    id: 'typhon',
    name: 'Typhon',
    keys: ['typhoncip30', 'typhon'],
    logo: '/wallets/typhon.png',
    url: 'https://typhonwallet.io/',
    domain: 'typhonwallet.io',
  },
  {
    id: 'begin',
    name: 'Begin',
    keys: ['begin'],
    logo: '/wallets/begin.png',
    url: 'https://begin.is/',
    domain: 'begin.is',
  },
];

export function knownWalletFor(key: string): KnownWallet | undefined {
  return KNOWN_WALLETS.find((wallet) => wallet.keys.includes(key));
}
