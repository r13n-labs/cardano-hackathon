import { Button } from '@ch/ui/components/button';
import { Link } from '@tanstack/react-router';
import { ArrowRightIcon, CheckIcon, LoaderIcon, PlusIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { AutomationProposal, TradeProposal } from '../lib/chat.tsx';
import { KeeperError, useRuleMutations } from '../lib/keeper.ts';
import { VENUE_NAMES } from '../lib/trade.ts';
import { useWallet } from '../lib/wallet.tsx';
import { WalletAction } from './wallet-button.tsx';

/** Something the assistant drafted, as a card the user can act on. The assistant itself cannot press the button. */
export function ProposalCard({ proposal }: { proposal: AutomationProposal | TradeProposal }) {
  return proposal.kind === 'automation' ? <AutomationCard rule={proposal} /> : <TradeCard trade={proposal} />;
}

function Card({ title, terms, children }: { title: string; terms: [string, string][]; children: ReactNode }) {
  return (
    <section className="enter flex flex-col gap-3 rounded-xl border border-foreground/20 bg-popover p-4">
      <header className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="tag h-6" data-tone="signal">
          <span className="dot" />
          Draft
        </span>
      </header>
      <dl className="flex flex-col text-[13px]">
        {terms.map(([label, value]) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-4 border-b border-border/70 py-2 last:border-0"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </section>
  );
}

function AutomationCard({ rule }: { rule: AutomationProposal }) {
  const { state, signMessage } = useWallet();
  const owner = state.status === 'connected' && state.networkId === 0 ? state.address : null;
  const { create } = useRuleMutations(owner, signMessage);
  const { kind: _kind, currentGapPct, netAdaNow, ...draft } = rule;

  const noVault = create.error instanceof KeeperError && create.error.status === 404;

  return (
    <Card
      title="Arbitrage rule"
      terms={[
        ['Trade when the gap is over', `${rule.minGapPct}%`],
        ['Gap now', currentGapPct === null ? 'Unknown' : `${currentGapPct.toFixed(2)}%`],
        ['Per trade', `${rule.tradeAda} ADA`],
        ['Slippage per leg', `${rule.slippagePct}%`],
        ...(rule.minProfitAda > 0 ? ([['Only if it earns', `${rule.minProfitAda} ADA`]] as [string, string][]) : []),
        ['Wait between trades', `${rule.cooldownSec} s`],
      ]}
    >
      {netAdaNow === null ? null : (
        <p className="text-[13px] leading-relaxed">
          {netAdaNow < 0 ? (
            <>
              At current prices one trade would{' '}
              <span className="text-negative">lose {Math.abs(netAdaNow).toFixed(2)} ADA</span> after fees. It takes a
              wider gap to pay.
            </>
          ) : (
            <>
              At current prices one trade would <span className="text-positive">make {netAdaNow.toFixed(2)} ADA</span>{' '}
              after fees.
            </>
          )}
        </p>
      )}
      {create.isSuccess ? (
        <p className="flex items-center justify-between gap-3 text-[13px]" role="status">
          <span className="flex items-center gap-2">
            <CheckIcon className="size-4 text-positive" />
            Added to your vault
          </span>
          <Link to="/automations" className="text-link underline-offset-4 hover:underline">
            See automations
          </Link>
        </p>
      ) : (
        <>
          {owner === null ? (
            <>
              <WalletAction className="w-full" />
              <p className="text-xs leading-relaxed text-muted-foreground">
                Then you can add this rule to your vault. The draft stays here.
              </p>
            </>
          ) : (
            <Button onClick={() => create.mutate(draft)} disabled={create.isPending}>
              {create.isPending ? <LoaderIcon className="animate-spin" /> : <PlusIcon />}
              Add to vault
            </Button>
          )}
          {create.isError ? (
            <p role="alert" className="text-xs leading-relaxed text-destructive">
              {noVault ? (
                <>
                  This wallet has no vault yet.{' '}
                  <Link to="/vault" className="underline underline-offset-4">
                    Create one
                  </Link>{' '}
                  first, then come back: this draft stays here.
                </>
              ) : (
                create.error.message
              )}
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}

function TradeCard({ trade }: { trade: TradeProposal }) {
  return (
    <Card
      title={trade.limitPrice ? 'Limit order' : 'Swap'}
      terms={[
        ['You pay', `${trade.pay.amount} ${trade.pay.symbol}`],
        trade.receive
          ? ['You get about', `${trade.receive.amount} ${trade.receive.symbol}`]
          : ['At', `${trade.limitPrice} ADA per tUSD`],
        ['Exchange', `${VENUE_NAMES[trade.venue]}, preprod`],
      ]}
    >
      <Button
        nativeButton={false}
        render={
          <Link
            to="/trade"
            search={{
              side: trade.side,
              venue: trade.venue,
              amount: trade.pay.amount,
              ...(trade.limitPrice ? { price: trade.limitPrice } : {}),
            }}
          />
        }
      >
        Review in Trade
        <ArrowRightIcon />
      </Button>
    </Card>
  );
}
