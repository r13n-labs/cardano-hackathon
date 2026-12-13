import { Button } from '@ch/ui/components/button';
import { Link } from '@tanstack/react-router';
import { ArrowRightIcon, CheckIcon, LoaderIcon, PlusIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { ruleCapacityProblem } from '../lib/automation.ts';
import type { AutomationProposal, TradeProposal } from '../lib/chat.tsx';
import { localKeeper, useRuleMutations, useRules, useVault } from '../lib/keeper.ts';
import { VENUE_NAMES } from '../lib/trade.ts';
import { useWallet } from '../lib/wallet.tsx';
import { ErrorNotice } from './states.tsx';
import { WalletAction } from './wallet-button.tsx';

/** Something the assistant drafted, as a card the user can act on. The assistant itself cannot press the button. */
export function ProposalCard({ proposal }: { proposal: AutomationProposal | TradeProposal }) {
  const { state } = useWallet();
  const owner = state.status === 'connected' && state.networkId === 0 ? state.address : null;
  return proposal.kind === 'automation' ? (
    <AutomationCard key={owner} owner={owner} rule={proposal} />
  ) : (
    <TradeCard trade={proposal} />
  );
}

function Card({
  title,
  terms,
  children,
  saved = false,
}: {
  title: string;
  saved?: boolean;
  terms: [string, string][];
  children: ReactNode;
}) {
  return (
    <section className="enter flex flex-col gap-3 rounded-xl border border-foreground/20 bg-popover p-3 sm:p-4">
      <header className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="tag h-6" data-tone={saved ? undefined : 'signal'}>
          <span className="dot" />
          {saved ? 'Saved' : 'Draft'}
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

function AutomationCard({ rule, owner }: { rule: AutomationProposal; owner: string | null }) {
  const { signMessage } = useWallet();
  const { create } = useRuleMutations(owner, signMessage);
  const { kind: _kind, currentGapPct, netAdaNow, ...draft } = rule;
  const status = useVault(owner);
  const vault = status.data?.vault;
  const rules = useRules(owner, !!vault);
  const problem = vault && ruleCapacityProblem(rule.tradeAda, vault.dailyLimitAda, localKeeper);
  // The same draft can be opened in the side panel and on the full chat page.
  const saved = rules.data?.find(
    (entry) =>
      entry.minGapBps === Math.round(rule.minGapPct * 100) &&
      entry.tradeLovelace === Math.round(rule.tradeAda * 1e6) &&
      entry.slippageBps === Math.round(rule.slippagePct * 100) &&
      entry.minProfitLovelace === Math.round(rule.minProfitAda * 1e6) &&
      entry.cooldownMs === Math.round(rule.cooldownSec * 1000),
  );

  function action() {
    if (!owner)
      return (
        <>
          <WalletAction className="w-full" />
          <p className="text-xs text-muted-foreground">Use a Preprod wallet with a vault to enable this rule.</p>
        </>
      );
    if (status.isLoadingError) return <ErrorNotice error={status.error} onRetry={() => void status.refetch()} />;
    if (status.isPending) return <p role="status">Checking your vault…</p>;
    if (!vault)
      return (
        <p className="text-sm">
          <Link to="/vault" className="text-link underline underline-offset-4">
            {status.data.creating ? 'Finish setting up your vault' : 'Create a vault'}
          </Link>{' '}
          first. Return to this chat to enable the rule.
        </p>
      );
    if (rules.isLoadingError) return <ErrorNotice error={rules.error} onRetry={() => void rules.refetch()} />;
    if (rules.isPending) return <p role="status">Checking your rules…</p>;
    if (saved || create.isSuccess)
      return (
        <p className="flex flex-wrap items-center justify-between gap-3 text-[13px]" role="status">
          <span className="flex items-center gap-2">
            <CheckIcon className="size-4 text-positive" />
            {saved?.enabled === false ? 'Rule saved and paused' : 'Rule enabled'}
          </span>
          <Link to="/automations" className="text-link underline-offset-4 hover:underline">
            Manage rules
          </Link>
        </p>
      );
    if (problem)
      return (
        <p className="text-sm text-warning">
          {problem} Ask for a smaller trade or{' '}
          <Link to="/automations" className="underline">
            review your rules
          </Link>
          .
        </p>
      );
    return (
      <>
        <p className="text-xs leading-relaxed text-muted-foreground">
          This enables automatic trades from your vault. Your wallet may ask you to sign in.
        </p>
        <Button
          onClick={() => create.mutate(draft)}
          disabled={create.isPending}
          className="h-auto min-h-10 whitespace-normal"
        >
          {create.isPending ? <LoaderIcon className="animate-spin" /> : <PlusIcon />}
          {create.isPending ? 'Adding rule…' : 'Add and enable rule'}
        </Button>
        {create.isError ? (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {create.error.message}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <Card
      title="Arbitrage rule"
      saved={!!saved || create.isSuccess}
      terms={[
        ['Minimum price gap', `${rule.minGapPct}%`],
        ['Gap when drafted', currentGapPct === null ? 'Unknown' : `${currentGapPct.toFixed(2)}%`],
        ['Per trade', `${rule.tradeAda} ADA`],
        ['Max slippage per order', `${rule.slippagePct}%`],
        ['Min profit before fees', `${rule.minProfitAda} ADA`],
        ['Wait between trades', `${rule.cooldownSec} s`],
      ]}
    >
      <p className="text-[13px] leading-relaxed">
        {netAdaNow === null ? (
          'The result after fees is unknown.'
        ) : (
          <>
            Estimated profit after fees when drafted{' '}
            <span className={netAdaNow < 0 ? 'text-negative' : 'font-medium'}>
              {netAdaNow > 0 ? '+' : ''}
              {netAdaNow.toFixed(2)} ADA
            </span>
            .
          </>
        )}{' '}
        Processing fees can turn a profit into a loss.
      </p>
      {action()}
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
          ? ['Estimate when drafted', `${trade.receive.amount} ${trade.receive.symbol}`]
          : ['Limit price', `${trade.limitPrice} ADA per tUSD`],
        ['Exchange', `${VENUE_NAMES[trade.venue]}, Preprod`],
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
