# Wallet X-Ray

**Paste any Solana wallet. Get the story.**

Wallet X-Ray is a Solana wallet analytics product built for the Superteam Earn
*Long Tail: Analytics, Data & Media with CoinGecko Data* track. Holdings are
read live from Solana RPC, every position is priced by the CoinGecko API, and
the result is interpreted — not just listed:

- **Total value + implied 24h P&L**, with per-position P&L contribution
- **Category exposure** — what the wallet is actually exposed to, using
  CoinGecko coin categories (memecoins, DeFi, liquid staking, RWA, …)
- **Concentration score** (HHI-based, 0–100) with top-1 / top-5 shares
- **Liquidity-adjusted value** — "could you actually exit?" Each top position
  is run through a constant-product exit model against its deepest
  GeckoTerminal DEX pool, so paper value and realizable value sit side by side
- **Dead-bag detection** — priced positions with under $1k of DEX liquidity
- **Biggest 24h movers** and a plain-language story summary
- **Ecosystem pulse** home screen: SOL macro, category heat, GeckoTerminal
  trending pools, and Solana-ecosystem movers

Three preloaded demo wallets (a whale, an active trader, a DeFi dabbler — real
public wallets) mean the product never starts empty. Every module is labeled
with the CoinGecko endpoint that powers it.

## How CoinGecko API data powers it

CoinGecko is the market-data core; the product does not work without it.

| Endpoint | Role |
| --- | --- |
| `simple/token_price/solana` | Prices every wallet holding by mint address, batched, with 24h change and market cap. The pricing workhorse. |
| `coins/markets?category=solana-ecosystem` | Ecosystem movers table; also the source of the baked token map (top 250 ecosystem coins). |
| `coins/{id}` | Coin categories + Solana mint mapping for the baked token map → category exposure buckets. |
| `coins/categories` | Category heat (market cap + 24h change per category) on the home pulse. |
| `simple/price?ids=solana` | SOL macro price in the pulse header. |
| `onchain/networks/solana/trending_pools` (GeckoTerminal) | Trending DEX pools with volume, liquidity and 24h change. |
| `onchain/networks/solana/tokens/{mint}?include=top_pools` (GeckoTerminal) | Per-position DEX liquidity (total + top-pool reserve) feeding the exit model and dead-bag flags. |
| `onchain/simple/networks/solana/token_price/{mints}` (GeckoTerminal) | Fallback pricing for long-tail mints CoinGecko has not listed, labeled "via GeckoTerminal" in the UI. |

Attribution ("Powered by CoinGecko") is shown in the header and footer, and
each module carries a source tag naming its endpoint.

## How Solana is used

- **Live holdings**: native SOL balance plus all SPL and Token-2022 accounts
  via `getBalance` / `getTokenAccountsByOwner` on Solana mainnet RPC,
  browser-direct (per-user IP, no key, no login, no wallet connection needed).
- **Address validation**: base58 / 32-byte check before any lookup.
- **Onchain links**: every position links to Solscan; the wallet header links
  to the account page. Token rows link to CoinGecko where a coin id is known.
- Native and wrapped SOL are merged into one economic position.

Token name/symbol/logo for mints outside the baked CoinGecko map comes from
the Jupiter token registry; unpriced holdings are shown in an explicit
"unpriced" bucket rather than dropped.

## Architecture

```
Browser (Vite + React + TypeScript SPA)
  ├─ Solana RPC (browser-direct) ............ holdings
  ├─ /api/cg/* ── Cloudflare Pages Function ─ CoinGecko Analyst API
  │                 (key from CG_API_KEY secret, endpoint allowlist,
  │                  edge cache 60–300s + stale-while-revalidate)
  └─ Jupiter registry ........................ long-tail token metadata
```

- **Key secrecy**: the CoinGecko API key exists only as a Cloudflare secret
  (production) and in a gitignored `.env` (local). The proxy enforces an
  endpoint allowlist so the key cannot be abused as a general relay, and edge
  caching keeps credit burn under ~50k/month at any traffic level.
- **Snapshot fallback**: `src/data/snapshot.json` (baked by
  `scripts/bake-snapshot.mjs`) contains the token map, ecosystem pulse and
  demo-wallet data. If live APIs fail — rate limits, or hackathon API access
  ending — demo wallets and the pulse render from the snapshot with a visible
  "snapshot" label instead of a dead page.
- **Analytics core** (`src/lib/analytics.ts`) is pure and unit-tested:
  positions, weights, implied P&L, HHI concentration, category buckets, and
  the constant-product exit model
  (`realizable = V · Q / (Q + V)`, Q ≈ top-pool quote reserve).

## Local development

```bash
npm install
cp .env.example .env   # then put your CoinGecko Analyst key in CG_API_KEY
npm run dev            # http://localhost:5173 — dev proxy injects the key server-side
npm test               # unit tests (analytics + address validation)
npm run lint
npm run build          # typecheck + production build to dist/
npm run bake           # refresh src/data/snapshot.json from live APIs
```

`.env` format:

```
CG_API_KEY=<your CoinGecko Analyst API key>
```

## Deploy (Cloudflare Pages)

1. Create a free Cloudflare account and a Pages project named `wallet-xray`
   connected to this repo (build command `npm run build`, output `dist`), or
   deploy directly: `npx wrangler pages deploy dist --project-name wallet-xray`.
2. Set the API key as a secret — never commit it:

   ```bash
   npx wrangler pages secret put CG_API_KEY --project-name wallet-xray
   ```

3. The Pages Function in `functions/api/cg/` is picked up automatically.

To test the production path locally: `cp .env .dev.vars && npm run build &&
npm run pages:dev`.

## Notes

- Demo wallets are real public wallets sampled from recent mainnet activity;
  labels describe the profile measured at bake time.
- Exit estimates are a conservative floor (deepest pool only, before routing
  across pools or CEX liquidity) and are labeled as estimates in the UI.
- Not financial advice.
