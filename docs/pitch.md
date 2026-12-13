# AdaPilot

Research Cardano markets and automate trades with a daily spending limit you control.

[Open the app](https://cardano-hackathon.r13n.workers.dev) · [View the nine-slide deck](pitch.pdf)

## The problem

Imagine you have 15 ADA to trade. You notice that tUSD costs less on SundaeSwap than on Minswap.
Is there enough of a gap to cover both exchanges’ fees? Will the difference still be there when you
get back to your laptop? And if you let a bot watch overnight, how much can it spend?

AdaPilot puts those decisions in one place. You can explore Cardano protocols, compare yields and
check quotes before connecting a wallet. The research uses mainnet data. Trades and vaults run on
Cardano Preprod with test funds.

## What a trader sees

> Draft a rule to trade 15 ADA when tUSD prices differ by at least 1% on Minswap and SundaeSwap.

The assistant turns that request into a draft. You see the price gap, trade size, slippage limit,
time between trades and estimated result after fees. The assistant cannot sign a transaction or
switch the rule on.

In [one test case](../apps/worker/test/drafts.test.ts), the gap was **1.82%**. The quoted trade
would have gained about 0.03 ADA before processing fees. Subtract the estimated 3.30 ADA in exchange
and network fees and the result is **a loss of 3.27 ADA**. The bot’s minimum-profit setting applies
before those fees. You can leave the draft off. No trade took place in this example.

For a one-off swap, you review the quote and sign with your wallet. For automation, you create a vault,
set its daily ADA limit and fund it with test ADA and tUSD. Once you enable a rule, a separate service
called the keeper checks prices every minute. It can submit both orders without asking for another
signature. You can pause the rule and inspect the activity log.

## What Cardano enforces

The trading rule tells the keeper when to act. The vault contracts limit what it can do. We combined
IOG’s ContractsLibrary with our own Aiken validators to restrict destinations, direct proceeds back
to the vault and cap daily ADA outflow. Order fees and deposits count toward that cap. The vault has
no on-chain market price check yet, so a trade within the limit can still lose money.

In a [recorded Preprod run](../README.md#deployed-on-preprod), the keeper placed
[two orders together](https://preprod.cardanoscan.io/transaction/1f250985bfb2ee6024411ab4c3844505d71325f9543da25bab50cff883e6a9c5).
It bought tUSD with 15 test ADA on [SundaeSwap](https://preprod.cardanoscan.io/transaction/742a47160c936559078ad95ef39fe78faeffecc6c61574491616e526c7e8d48d)
and sold some of its existing tUSD balance on [Minswap](https://preprod.cardanoscan.io/transaction/eac81363a7a62c5c810405e9b7e5733dcbd9e2e77688bc5ee7ecb57efebe2235).
The exchanges filled the orders separately. Both payouts went to the vault’s inbox.

In separate checks, the vault scripts rejected a 600 ADA spend against a 500 ADA daily limit,
a payment to the bot and a payment to a stranger. Each failed before submission.

## How AdaPilot could make money

Our first customers would be active Cardano traders who already check multiple markets throughout
the day. We would keep research, quote comparison and one monitored rule free. We would test
**AdaPilot Pro at $15 per month** for traders who want several rules running at once and alerts
when an order fills or needs attention. A subscriber gets the same service on a day when the
best decision is to skip every trade.

At 100 paying subscribers, that would be **$1,500 in monthly revenue** before data, infrastructure,
network fees and support. This is an example. The Preprod demo is free, and we have yet to test
what traders will pay.

## The next test

We want Cardano traders to [try the demo vault](https://cardano-hackathon.r13n.workers.dev/vault)
and tell us which events would bring them back. We would track weekly use, invite returning users
to a paid pilot and measure renewals alongside the cost of running each vault. Before trading on
mainnet, we plan to add on-chain price checks and commission an independent contract audit.

Aleksa Urosevic built the vault contracts and keeper. Tanish Baansal built the app, assistant,
backend and exchange integrations.
