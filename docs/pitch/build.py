"""Builds docs/pitch/index.html (the pitch deck) from the slides below.

Run `python3 docs/pitch/build.py`, then print to PDF:
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
    --no-pdf-header-footer --print-to-pdf=docs/pitch.pdf "file://$PWD/docs/pitch/index.html"
"""

from pathlib import Path

HERE = Path(__file__).parent
STYLE = (HERE / "style.css").read_text()

NAV = [
    "Cover", "Problem", "The harness", "AI built in", "Execution",
    "Proof", "Business", "Go to market", "Roadmap", "Try it",
]

SLIDES = []


def slide(foot, body):
    SLIDES.append((foot, body))


# 1. Cover
slide("Cardano DevX Hackathon 2026<br>Built with cardano-init and IOG ContractsLibrary", """
<div class="kicker"><span class="tag">Preprod · live</span> Cardano DeFi, one workspace</div>
<h1>The DeFi harness for Cardano,<br>with AI built in.</h1>
<p class="lede">Research, trade, earn and automate across Cardano DeFi from one place. An assistant that knows the
ecosystem answers in plain words, turns ideas into rules and, when you allow it, acts for you from a vault whose limits
the chain enforces.</p>
<div class="cover-meta">
  <span class="tag">Research · yields · portfolio</span>
  <span class="tag">Minswap V2 · SundaeSwap V4</span>
  <span class="tag">AI assistant · automations</span>
  <span class="tag">Agent vault on ContractsLibrary</span>
</div>
<p class="quote">All of Cardano DeFi,<br><em>one workspace, one assistant.</em></p>
""")

# 2. Problem
slide("Data: DefiLlama, 13 Dec 2026", """
<div class="kicker">The problem</div>
<h2>Cardano DeFi is spread thin,<br>and hard to find your way into.</h2>
<div class="grid g3">
  <div class="card"><h3>Fragmented</h3><p>Every DEX, lender and yield source has its own app. Comparing them, or acting on a
  price gap between two of them, means juggling tabs all day.</p></div>
  <div class="card"><h3>Hard to enter</h3><p>Newcomers from EVM and Solana do not know which protocols exist, where the
  liquidity is, or how Cardano's UTxO model changes the way things work.</p></div>
  <div class="card"><h3>Nobody watches 24/7</h3><p>Opportunities appear while you sleep. Automating them today means a
  bot with your signing key, and one bug or bad prompt can empty the wallet.</p></div>
</div>
<div class="strip">
  <div><div class="l">Cardano DEX volume, 12 months</div><div class="v">$787M</div></div>
  <div><div class="l">DEX volume, last 30 days</div><div class="v">$51.3M</div></div>
  <div><div class="l">Fees paid to Cardano DeFi, 12 months</div><div class="v">$7.4M</div></div>
  <div><div class="l">Cardano DeFi TVL</div><div class="v">$36.8M</div></div>
</div>
<p class="src">Source: DefiLlama (dexs/Cardano, fees/Cardano, chains), read 13 Dec 2026.</p>
""")

# 3. The harness
slide("Live = in the app on preprod today", """
<div class="kicker">The harness</div>
<h2>Everything you do in Cardano DeFi,<br>in one workspace.</h2>
<div class="grid g4">
  <div class="card"><span class="tag">Live</span><h3 style="margin-top:10px">Research</h3><p>Every Cardano DeFi
  protocol: TVL on Cardano, categories, trends and a page per protocol. Each figure shows its source and age.</p></div>
  <div class="card"><span class="tag">Live</span><h3 style="margin-top:10px">Yields</h3><p>Pools and lending markets,
  APY split into base and rewards, 30-day mean, stablecoin and impermanent-loss flags.</p></div>
  <div class="card"><span class="tag">Live</span><h3 style="margin-top:10px">Portfolio</h3><p>Balances, staking
  rewards and native tokens for any connected wallet or pasted address.</p></div>
  <div class="card"><span class="tag">Live</span><h3 style="margin-top:10px">Assistant</h3><p>Ask anything about
  Cardano DeFi in plain words, from any page, with answers grounded in live data.</p></div>
  <div class="card"><span class="tag">Live</span><h3 style="margin-top:10px">Automations</h3><p>Rules that watch the
  market 24/7, with every check and trade in a live feed.</p></div>
  <div class="card sig"><span class="tag">Live</span><h3 style="margin-top:10px">Agent vault</h3><p>Let the agent
  execute for you, inside limits the chain enforces. Create, fund and close it from your wallet.</p></div>
  <div class="card"><span class="tag">Preprod</span><h3 style="margin-top:10px">Trade</h3><p>Minswap V2 and
  SundaeSwap V4 orders, placed by the agent today. A swap screen with a chart comes next.</p></div>
  <div class="card"><span class="tag">Next</span><h3 style="margin-top:10px">Lending</h3><p>Supply and borrow through
  Surf Lending, the lending protocol that runs on preprod, with more venues on mainnet.</p></div>
</div>
""")

# 4. AI built in
slide("The assistant reads; the keeper acts within limits", """
<div class="kicker">AI built in</div>
<h2>An assistant that knows Cardano,<br>and an agent that never sleeps.</h2>
<div class="grid g3">
  <div class="card"><h3>Ask</h3><p>"Which Cardano protocols grew most this month?" "Where can I earn on USDM?" "What is
  in my wallet?" The assistant answers from live research, yields and balances, and says how fresh its data is.</p></div>
  <div class="card"><h3>Decide</h3><p>Turn an idea into a rule: "trade ADA/tUSD between Minswap and Sundae when the gap
  is above 3%, 15 ADA at a time". Set the size, slippage and cooldown, then switch it on.</p></div>
  <div class="card sig"><h3>Act</h3><p>The keeper checks every rule around the clock. When one fires, it places the
  orders from your vault, collects the results, and logs every check and trade with a link to the chain.</p></div>
</div>
<div class="grid g2" style="margin-top:14px">
  <div class="card"><h3>Built to be trusted</h3><ul>
    <li>The assistant can only read: no signing, no submitting</li>
    <li>Strict limits per turn on tools and time</li>
    <li>Provider data is validated before the model sees it</li></ul></div>
  <div class="card"><h3>Built to be honest</h3><ul>
    <li>Every figure carries its source and age</li>
    <li>Stale data is flagged, missing data stays blank</li>
    <li>Every agent action links to its transaction</li></ul></div>
</div>
""")

# 5. Execution with guardrails
slide("on-chain/validators: vault_guard, vault_inbox", """
<div class="kicker">Execution with guardrails</div>
<h2>When the agent acts, the chain<br>decides what it is allowed to do.</h2>
<p class="lede">Execution happens from an agent vault: an on-chain wallet you own, with the agent as co-signer. The
limits are checked by Cardano validators on every transaction, so they hold even if the agent or our server fails.</p>
<div class="grid g3">
  <div class="card"><h3>The agent can never</h3><ul>
    <li>Pay anyone but Minswap, Sundae or you</li>
    <li>Place an order that pays itself, or cancel one</li>
    <li>Spend past your daily cap</li>
    <li>Pay a fee with your funds</li></ul></div>
  <div class="card"><h3>You can always</h3><ul>
    <li>Close the vault and take everything back</li>
    <li>Cancel any order the agent placed</li>
    <li>Pause or change the rules</li></ul></div>
  <div class="card sig"><h3>How it is built</h3><p>IOG ContractsLibrary smart wallet, Settings and spending limit,
  plus our Aiken validators: vault_guard (where funds may go, DEX order checks) and vault_inbox (DEX results can only
  return to the vault). 33 tests, most of them attacks.</p></div>
</div>
""")

# 6. Proof
slide("Every hash in the repo README, on cardanoscan preprod", """
<div class="kicker"><span class="tag">Preprod</span> Proof, not slides</div>
<h2>It runs today, against real DEXes.</h2>
<div class="grid g2" style="margin-top:20px">
  <div class="card">
    <h3>The vault on preprod</h3>
    <table class="tx" style="margin-top:8px">
      <tr><td>Vault created, rules registered</td><td>032ef9c3…</td></tr>
      <tr><td>Agent swaps 50 ADA on Minswap</td><td>572c97a5…</td></tr>
      <tr><td>Minswap fills at the exact quote</td><td>baec60ec…</td></tr>
      <tr><td>Agent swaps 20 ADA on SundaeSwap</td><td>3c8290e1…</td></tr>
      <tr><td>Results swept into the vault</td><td>3b771e63…</td></tr>
    </table>
  </div>
  <div class="card sig">
    <h3>A live arbitrage, run by the keeper</h3>
    <p>tUSD: 1.89 ADA on Sundae, 2.01 on Minswap. A 6.3% gap.</p>
    <table class="tx" style="margin-top:6px">
      <tr><td>Buy on Sundae + sell on Minswap, one vault tx</td><td>1f250985…</td></tr>
      <tr><td>Sundae fills: 7.91025 tUSD (quoted 7.91025)</td><td>742a4716…</td></tr>
      <tr><td>Minswap fills: 15.740457 ADA (quoted 15.740457)</td><td>eac81363…</td></tr>
    </table>
  </div>
</div>
<div class="card" style="margin-top:14px">
  <h3>The attacks, against the real vault</h3>
  <table style="margin-top:6px">
    <tr><td>Agent pays itself 10 ADA</td><td class="r no">Rejected by vault_guard</td></tr>
    <tr><td>Agent pays a stranger 10 ADA</td><td class="r no">Rejected by vault_guard</td></tr>
    <tr><td>Agent sends 600 ADA against a 500 ADA daily cap</td><td class="r no">Rejected by the spending limit</td></tr>
  </table>
</div>
""")

# 7. Business
slide("Projections, year 2 after mainnet. Assumptions stated.", """
<div class="kicker">How it makes money</div>
<h2>Three revenue lines, near-zero marginal cost.</h2>
<div class="grid g3" style="margin-top:18px">
  <div class="card"><h3>Pro plan · $15 / month</h3><p>Free: research, assistant, one vault and one rule. Pro:
  unlimited rules, faster checks, more pairs and strategies, alerts.</p></div>
  <div class="card"><h3>Execution fee · 0.10%</h3><p>On volume the agent trades from a vault. Enforced on chain: one
  more allowed output in vault_guard.</p></div>
  <div class="card"><h3>Harness as a service</h3><p>Wallets and other AI agents (via MCP) use our research API and
  guarded vaults, per vault or revenue share.</p></div>
</div>
<div class="grid g2" style="margin-top:14px; grid-template-columns: 1.45fr 1fr">
  <div class="card" style="padding:10px 12px">
    <table>
      <tr><th>Scenario</th><th class="r">Pro users</th><th class="r">Share of DEX vol.</th><th class="r">Subscriptions</th><th class="r">Exec. fees</th><th class="r">Total / yr</th></tr>
      <tr><td>Conservative</td><td class="r">300</td><td class="r">1%</td><td class="r">$54k</td><td class="r">$8k</td><td class="r">$62k</td></tr>
      <tr class="hl"><td>Base</td><td class="r">1,500</td><td class="r">5%</td><td class="r">$270k</td><td class="r">$39k</td><td class="r">$309k</td></tr>
      <tr><td>Upside (+ 2 wallet partners)</td><td class="r">5,000</td><td class="r">10%</td><td class="r">$900k</td><td class="r">$79k</td><td class="r">$1.04M</td></tr>
    </table>
  </div>
  <div class="card">
    <h3>Costs and break-even</h3>
    <ul>
      <li>Chain data, keeper servers, Workers: about $500 / month</li>
      <li>Assistant on free or low-cost models</li>
      <li>Break-even at about 35 Pro users</li>
      <li>Gross margin above 90%</li>
    </ul>
  </div>
</div>
<p class="src">Volume share applies to Cardano's $787M of DEX volume in the last 12 months (DefiLlama). Upside adds
$60k from two wallet partners. Cardano DeFi users paid $7.4M in fees over the same period, so they already pay for
execution.</p>
""")

# 8. Go to market
slide("From one workspace to the agent layer of Cardano", """
<div class="kicker">Go to market</div>
<h2>Start as the place to explore Cardano DeFi,<br>grow into how people act on it.</h2>
<div class="grid g3">
  <div class="card"><h3>1 · Newcomers and traders</h3><p>Free research, yields and an assistant that explains
  Cardano bring people in. Automations and the vault turn them into Pro users.</p></div>
  <div class="card"><h3>2 · Wallets</h3><p>Lace, Eternl and others embed our research and "let an agent trade for me",
  with the guarded vault behind it, instead of building their own.</p></div>
  <div class="card sig"><h3>3 · Other AI agents</h3><p>An MCP server so any agent can research Cardano and trade
  through a vault whose limits the user set.</p></div>
</div>
<div class="strip" style="grid-template-columns: repeat(3,1fr)">
  <div><div class="l">Why Cardano</div><div class="v" style="font-size:16px; line-height:1.35">eUTxO makes every rule checkable per transaction</div></div>
  <div><div class="l">Why now</div><div class="v" style="font-size:16px; line-height:1.35">AI agents are arriving; a safe place for them to act is missing</div></div>
  <div><div class="l">Moat</div><div class="v" style="font-size:16px; line-height:1.35">Guard scripts per venue, plus curated research</div></div>
</div>
""")

# 9. Roadmap and limits
slide("Honest about what is not done", """
<div class="kicker">Roadmap</div>
<h2>What comes next, and what we know is missing.</h2>
<div class="grid g2">
  <div class="card">
    <h3>Next</h3>
    <ul>
      <li>A swap screen with a candlestick chart, on Minswap and Sundae</li>
      <li>Lending through Surf Lending, more venues on mainnet</li>
      <li>Rules from chat: the assistant writes the automation for you</li>
      <li>Slippage check in vault_guard against the pool price</li>
      <li>Pro plan, on-chain execution fee, audit, then mainnet</li>
    </ul>
  </div>
  <div class="card">
    <h3>Known limits today</h3>
    <ul>
      <li>Testnet only; ContractsLibrary is pre-release and unaudited</li>
      <li>Small arbitrage trades lose to DEX batcher fees (about 3.3 ADA per round trip): the strategy needs size</li>
      <li>The agent can still trade at a poor price; the result always returns to the vault</li>
      <li>The protocol API is unauthenticated; rules only steer the agent inside on-chain limits</li>
    </ul>
  </div>
</div>
""")

# 10. Try it
slide("Cardano DevX Hackathon 2026", """
<div class="kicker">Try it</div>
<h2>Run it against preprod<br>with one command.</h2>
<div class="card" style="margin-top:26px">
  <h3>Get started</h3>
  <p>Repository: github.com/r13n-labs/cardano-hackathon · run <b>just frontend</b> against preprod · contract addresses
  and every transaction in this deck are in the README.</p>
</div>
<p class="quote" style="font-size:38px">All of Cardano DeFi,<br><em>one workspace, one assistant.</em></p>
""")


def rail(active, foot):
    items = "".join(
        f'<li class="on">{i + 1:02d} · {name}</li>' if i == active else f"<li>{i + 1:02d} · {name}</li>"
        for i, name in enumerate(NAV)
    )
    return (
        '<aside class="rail"><div class="mark">Harness<small>Cardano DeFi, AI built in</small></div>'
        f'<ol>{items}</ol><div class="foot">{foot}</div></aside>'
    )


html = [
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    "<title>Harness · the DeFi harness for Cardano</title>\n"
    "<!-- Generated by build.py: edit the slides there, not here. -->\n"
    f"<style>\n{STYLE}\n</style>\n</head>\n<body>\n"
]
for index, (foot, body) in enumerate(SLIDES):
    html.append(f'<section class="slide">{rail(index, foot)}<main class="paper">{body}</main></section>\n')
html.append("</body>\n</html>\n")
(HERE / "index.html").write_text("".join(html))
print(f"Wrote {len(SLIDES)} slides to {HERE / 'index.html'}")
