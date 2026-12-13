import { ExternalLinkIcon } from 'lucide-react';

import { explorerTx } from '../lib/keeper.ts';

export function TxLink({ txHash, label }: { txHash: string; label?: string }) {
  return (
    <a
      href={explorerTx(txHash)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-xs text-link hover:underline"
    >
      {label ?? `${txHash.slice(0, 8)}…`}
      <ExternalLinkIcon className="size-3" />
    </a>
  );
}
