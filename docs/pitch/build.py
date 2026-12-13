"""Build the offline AdaPilot deck with Python 3. Run from the repo root:

    python3 docs/pitch/build.py
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
        --no-pdf-header-footer --print-to-pdf=docs/pitch.pdf "file://$PWD/docs/pitch/index.html"

Use a fresh Chrome profile when another instance is open. The images and fonts are local.
"""

from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = "https://cardano-hackathon.r13n.workers.dev"
EXPLORER = "https://preprod.cardanoscan.io/transaction/"
# The demo receipts are also listed in README.md. Regenerate the matching QR if a target changes.
ORDERS = EXPLORER + "1f250985bfb2ee6024411ab4c3844505d71325f9543da25bab50cff883e6a9c5"
BUY = EXPLORER + "742a47160c936559078ad95ef39fe78faeffecc6c61574491616e526c7e8d48d"
SELL = EXPLORER + "eac81363a7a62c5c810405e9b7e5733dcbd9e2e77688bc5ee7ecb57efebe2235"
BRAND = '<div class="brand"><img src="assets/mark.svg" alt="">AdaPilot</div>'

# Each tuple is a slide's CSS class, section label and HTML content.
SLIDES = [
    ("cover", "", f"""
      {BRAND}
      <h1>Cardano DeFi.<br><em>On your terms.</em></h1>
      <p>Research markets and automate trades with a daily limit you control.</p>
    """),
    ("intro", "What is AdaPilot?", """
      <h2>An AI assistant <strong>drafts your rule.</strong><br>
      A bot can <strong>trade on two exchanges.</strong><br>
      <strong>Cardano enforces</strong> your daily ADA limit.</h2>
      <p class="note">Research uses mainnet data. Trades use test funds on Cardano Preprod.</p>
    """),
    ("problem", "The problem", """
      <h2>What does a price gap really buy you?</h2>
      <div class="split">
        <ol>
          <li><h3>Two different quotes</h3><p>For the same 15 ADA, Minswap and SundaeSwap can offer different amounts of tUSD.</p></li>
          <li><h3>A moving target</h3><p>By the time you check both prices and add up the fees, the gap can change.</p></li>
          <li><h3>A question of trust</h3><p>A bot can keep watching. How much of your wallet should it be able to spend?</p></li>
        </ol>
        <aside class="panel">
          <div class="label">A trader’s question</div>
          <blockquote>“Can I leave this running overnight and <em>cap what it spends?</em>”</blockquote>
        </aside>
      </div>
    """),
    ("flow", "How it works", """
      <h2>From a question to a trading rule</h2>
      <div class="example">
        <div class="label">Ask the assistant</div>
        <blockquote>“Draft a rule to trade <em>15 ADA</em> when tUSD prices differ by <em>at least 1%</em>.”</blockquote>
      </div>
      <ol>
        <li><h3>Compare</h3><p>AdaPilot checks both exchanges and estimates the result after fees.</p></li>
        <li><h3>Review</h3><p>The assistant drafts the rule. You can change it or walk away.</p></li>
        <li><h3>Set limits</h3><p>Set the daily cap, fund your vault with test ADA and tUSD, then enable the rule.</p></li>
        <li><h3>Monitor</h3><p>The bot checks prices every minute. You can review each trade or pause the rule.</p></li>
      </ol>
    """),
    ("draft", "Product demo", """
      <div class="decision">
        <h2>Would you enable this rule?</h2>
        <p>The gap reached 1.82%, above the 1% trigger. But the estimated fees outweighed the gain.</p>
        <dl>
          <div><dt>Gain before processing fees</dt><dd>+0.03 ADA</dd></div>
          <div><dt>Estimated round-trip fees</dt><dd>−3.30 ADA</dd></div>
          <div><dt>Estimated result</dt><dd>−3.27 ADA</dd></div>
        </dl>
        <p>The bot checks minimum profit <strong>before fees.</strong> Seeing the net estimate lets you reject a costly rule.</p>
      </div>
      <img class="rule" src="assets/rule.png" alt="AdaPilot draft showing a 15 ADA trade and an estimated 3.27 ADA loss after fees.">
      <p class="note">Example from the app’s automated tests. No trade took place.</p>
    """),
    ("proof", "Cardano Preprod", f"""
      <h2>What the vault allowed and what it blocked</h2>
      <div class="split">
        <article class="panel">
          <div class="label">Completed trade</div>
          <h3>Two orders, one submission</h3>
          <p>The bot bought tUSD on SundaeSwap with 15 test ADA. On Minswap, it sold tUSD the vault already held.</p>
          <p>Each exchange filled its order separately. Both payouts went to the vault’s inbox.</p>
          <div class="links"><a href="{ORDERS}">Orders</a><a href="{BUY}">Buy receipt</a><a href="{SELL}">Sell receipt</a></div>
        </article>
        <article class="panel">
          <div class="label">Rejected attempt</div>
          <h3>600 ADA against a 500 ADA cap</h3>
          <p>In a separate test, the vault scripts rejected a spend above the daily limit before the bot could submit it.</p>
          <p>The scripts also rejected payments to the bot itself and to an unrelated address.</p>
        </article>
      </div>
      <p class="note">The vault limits daily ADA outflow and where funds can go. It does not check the market price.</p>
    """),
    ("business", "How AdaPilot could make money", """
      <h2>Would active traders pay for monitoring?</h2>
      <div class="plans">
        <div>
          <div class="label">For new users</div>
          <h3>Free</h3>
          <p>Explore protocols and yields, compare quotes and run one rule.</p>
        </div>
        <div>
          <div class="label">Proposed Pro plan</div>
          <h3>$15 <small>per month</small></h3>
          <p>Monitor several rules and get alerts when orders fill or need attention.</p>
        </div>
        <div>
          <div class="label">Illustrative revenue</div>
          <h3>$1,500 <small>per month</small></h3>
          <p>100 subscribers at $15 each, before hosting, data, network fees and support.</p>
        </div>
      </div>
      <p class="thesis">A flat fee pays us for watching the market, even when the best decision is to skip a trade.</p>
      <p class="note">The demo is free. Pricing and subscriber counts are hypothetical.</p>
    """),
    ("team", "Team and next steps", """
      <h2>From test trades to a paid pilot</h2>
      <div class="split">
        <div>
          <div class="label">Who built AdaPilot</div>
          <div class="person"><h3>Aleksa Urosevic</h3><p>Vault contracts, transaction checks and the trading bot</p></div>
          <div class="person"><h3>Tanish Baansal</h3><p>Web app, assistant, backend and exchange integrations</p></div>
        </div>
        <div>
          <div class="label">What we need to learn</div>
          <ol>
            <li><h3>Will traders come back?</h3><p>Invite Cardano traders to try one rule on Preprod and track weekly use.</p></li>
            <li><h3>Will they pay for alerts?</h3><p>Offer returning traders a $15 monthly pilot and measure renewals.</p></li>
            <li><h3>What must change before mainnet?</h3><p>Add on-chain price checks and commission an independent contract audit.</p></li>
          </ol>
        </div>
      </div>
    """),
    ("close", "Try AdaPilot", f"""
      <h2>See the vault in action</h2>
      <p>Explore the demo without a wallet. To place your own test trade, connect a Preprod wallet.</p>
      <div class="split">
        <article class="panel">
          <a href="{APP}" aria-label="Open AdaPilot"><img src="assets/app-qr.png" alt="QR code for the AdaPilot web app"></a>
          <div><h3><a href="{APP}">Open AdaPilot</a></h3><p>Compare quotes and inspect the demo vault’s daily limit.</p></div>
        </article>
        <article class="panel">
          <a href="{ORDERS}" aria-label="Open the Preprod transaction"><img src="assets/orders-qr.png" alt="QR code for the two orders on Cardanoscan"></a>
          <div><h3><a href="{ORDERS}">Check the orders</a></h3><p>See both orders in one transaction on Cardanoscan.</p></div>
        </article>
      </div>
      <p class="note">Cardano DevX Hackathon 2026</p>
    """),
]


def section(index, kind, label, body):
    heading = f'<div class="kicker">{label}</div>' if label else ""
    footer = (
        f'<footer>{BRAND}<span>{index:02d} / {len(SLIDES):02d}</span></footer>'
        if index > 1 else ""
    )
    return f'<section class="slide {kind}">{heading}{body}{footer}</section>'


if __name__ == "__main__":
    pages = "\n".join(section(i, *slide) for i, slide in enumerate(SLIDES, 1))
    style = (HERE / "style.css").read_text(encoding="utf-8")
    (HERE / "index.html").write_text(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AdaPilot | Cardano DeFi on your terms</title>
<!-- Generated by build.py. Edit the source and regenerate. -->
<style>
{style}
</style>
</head>
<body>
{pages}
</body>
</html>
""", encoding="utf-8")
    print(f"Wrote {len(SLIDES)} slides to {HERE / 'index.html'}")
