// Bake src/data/snapshot.json: CoinGecko token map (top Solana-ecosystem
// coins with categories), ecosystem pulse, and demo-wallet data. This is the
// fallback that keeps the live link useful if API access ends (Dec 31) or
// rate limits bite during judging. Run: npm run bake
// Reads CG_API_KEY from .env; never prints it.
import { readFileSync, writeFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split('\n').filter(l => l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const KEY = env.CG_API_KEY;
if (!KEY) { console.error('CG_API_KEY missing from .env'); process.exit(1); }

const CG = 'https://pro-api.coingecko.com/api/v3';
const RPC = 'https://api.mainnet-beta.solana.com';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cg(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(CG + '/' + path, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 429) { await sleep(2000 * (attempt + 1)); continue; }
    throw new Error(`CoinGecko ${path.split('?')[0]} -> HTTP ${r.status}`);
  }
  throw new Error(`CoinGecko ${path.split('?')[0]} -> rate limited`);
}

async function rpc(method, params) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(RPC, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const body = await r.json().catch(() => null);
    if (body?.result !== undefined) return body.result;
    await sleep(900 * (attempt + 1));
  }
  throw new Error(`RPC ${method} failed`);
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

// Demo wallets: real active public wallets found by sampling recent block
// signers (scripts/probe6.mjs). Labels describe the profile we measured at
// bake time; --evaluate re-measures candidates before choosing.
const CANDIDATES = [
  'Gygj9QQby4j2jryqyqBHvLP7ctv2SaANgh4sCb69BUpA',
  'FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT',
  'sp1nLqqjVZ1kTusFjJmHp1xHDpH6M4F7KXCr1iJ3xpX',
  '9uFDvq24JQ8SzbFuQ5opBDfNy2NoCxUJCHdSapBxLufF',
  'GG5ATPW7bxGm5y4aGa2uWWZV1JvjETiM2Rabc2fT8Y7f',
  '83TSSS7qojPowqrrvH23mCrhEJjnJG2ygaf7FEq9ZgKC',
  'stnkwFt5Ao6Kq9QqfuLchMHJDxBSD6sqeJfiqM3aAKr',
  'px1rbjiEWwwcq1epXSsTMJERyQy7h4vg4VopqFz2HwH',
];

async function fetchHoldings(address) {
  const balance = await rpc('getBalance', [address]);
  await sleep(500);
  const classic = await rpc('getTokenAccountsByOwner', [address,
    { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }]);
  await sleep(500);
  const t22 = await rpc('getTokenAccountsByOwner', [address,
    { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }])
    .catch(() => ({ value: [] }));
  const byMint = new Map();
  for (const e of [...classic.value, ...t22.value]) {
    const { mint, tokenAmount } = e.account.data.parsed.info;
    const amount = tokenAmount.uiAmount ?? 0;
    if (amount <= 0) continue;
    const ex = byMint.get(mint);
    if (ex) ex.amount += amount;
    else byMint.set(mint, { mint, amount, decimals: tokenAmount.decimals });
  }
  const solBalance = balance.value / 1e9;
  if (solBalance > 0) {
    const wrapped = byMint.get(SOL_MINT);
    if (wrapped) wrapped.amount += solBalance;
    else byMint.set(SOL_MINT, { mint: SOL_MINT, amount: solBalance, decimals: 9 });
  }
  const holdings = [...byMint.values()];
  return { solBalance, holdings };
}

async function fetchPrices(mints) {
  const prices = {};
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    const data = await cg(`simple/token_price/solana?contract_addresses=${batch.join(',')}` +
      `&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`);
    for (const [mint, info] of Object.entries(data)) {
      if (typeof info.usd === 'number') {
        prices[mint] = { usd: info.usd, change24hPct: info.usd_24h_change ?? null,
          marketCapUsd: info.usd_market_cap ?? null, source: 'coingecko' };
      }
    }
  }
  const missing = mints.filter(m => !prices[m]);
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    try {
      const data = await cg(`onchain/simple/networks/solana/token_price/${batch.join(',')}`);
      for (const [mint, raw] of Object.entries(data.data.attributes.token_prices)) {
        const usd = Number(raw);
        if (Number.isFinite(usd) && usd > 0) {
          prices[mint] = { usd, change24hPct: null, marketCapUsd: null, source: 'geckoterminal' };
        }
      }
    } catch { /* unpriced stays unpriced */ }
  }
  return prices;
}

async function fetchLiquidity(mints) {
  const out = {};
  await mapLimit(mints, 4, async (mint) => {
    try {
      const data = await cg(`onchain/networks/solana/tokens/${mint}?include=top_pools`);
      const pools = (data.included ?? []).filter(i => i.type === 'pool')
        .map(p => ({ name: p.attributes.name ?? null, dex: p.attributes.dex_id ?? null,
          reserve: Number(p.attributes.reserve_in_usd) }))
        .filter(p => Number.isFinite(p.reserve))
        .sort((a, b) => b.reserve - a.reserve);
      out[mint] = {
        totalReserveUsd: Number(data.data.attributes.total_reserve_in_usd) || null,
        topPoolReserveUsd: pools[0]?.reserve ?? null,
        topPoolName: pools[0]?.name ?? null,
        topPoolDex: pools[0]?.dex ?? null,
      };
    } catch { /* no DEX presence */ }
  });
  return out;
}

async function buildTokenMap() {
  const markets = await cg('coins/markets?vs_currency=usd&category=solana-ecosystem' +
    '&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h');
  console.log(`token map: ${markets.length} ecosystem coins, fetching details…`);
  const tokenMap = {};
  let done = 0;
  await mapLimit(markets, 6, async (coin) => {
    try {
      const detail = await cg(`coins/${coin.id}?localization=false&tickers=false` +
        '&market_data=false&community_data=false&developer_data=false&sparkline=false');
      const mint = detail.platforms?.solana;
      if (mint) {
        tokenMap[mint] = {
          coingeckoId: coin.id,
          symbol: coin.symbol.toUpperCase(),
          name: coin.name,
          image: coin.image ?? null,
          categories: detail.categories ?? [],
        };
      }
    } catch { /* skip coin */ }
    if (++done % 50 === 0) console.log(`  ${done}/${markets.length}`);
  });
  // SOL itself is priced via wrapped mint; make sure it is in the map.
  tokenMap[SOL_MINT] = { coingeckoId: 'solana', symbol: 'SOL', name: 'Solana',
    image: tokenMap[SOL_MINT]?.image ?? null, categories: ['Solana Ecosystem'] };
  console.log(`token map: ${Object.keys(tokenMap).length} mints mapped`);
  return { tokenMap, markets };
}

async function buildPulse(markets) {
  const [pools, categories, sol] = await Promise.all([
    cg('onchain/networks/solana/trending_pools?page=1'),
    cg('coins/categories'),
    cg('simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true'),
  ]);
  const PULSE_CATEGORIES = ['solana-ecosystem', 'solana-meme-coins', 'decentralized-finance-defi',
    'liquid-staking-tokens', 'artificial-intelligence', 'gaming', 'real-world-assets-rwa', 'depin'];
  return {
    solPriceUsd: sol.solana?.usd ?? null,
    solChange24hPct: sol.solana?.usd_24h_change ?? null,
    trendingPools: pools.data.slice(0, 8).map(p => {
      const baseId = p.relationships?.base_token?.data?.id ?? '';
      return {
        name: p.attributes.name,
        baseSymbol: p.attributes.name.split('/')[0]?.trim() ?? p.attributes.name,
        priceUsd: Number(p.attributes.base_token_price_usd) || null,
        change24hPct: Number(p.attributes.price_change_percentage?.h24) || null,
        volume24hUsd: Number(p.attributes.volume_usd?.h24) || null,
        reserveUsd: Number(p.attributes.reserve_in_usd) || null,
        poolAddress: p.attributes.address,
        baseMint: baseId.startsWith('solana_') ? baseId.slice(7) : null,
      };
    }),
    categories: PULSE_CATEGORIES.map(id => categories.find(c => c.id === id))
      .filter(c => c && c.market_cap !== null)
      .map(c => ({ id: c.id, name: c.name, marketCapUsd: c.market_cap,
        change24hPct: c.market_cap_change_24h, volume24hUsd: c.volume_24h })),
    topMovers: [...markets]
      .filter(m => m.price_change_percentage_24h_in_currency != null && (m.market_cap ?? 0) > 10_000_000)
      .sort((a, b) => Math.abs(b.price_change_percentage_24h_in_currency) -
        Math.abs(a.price_change_percentage_24h_in_currency))
      .slice(0, 6)
      .map(m => ({ id: m.id, symbol: m.symbol.toUpperCase(), name: m.name, image: m.image,
        priceUsd: m.current_price, change24hPct: m.price_change_percentage_24h_in_currency,
        marketCapUsd: m.market_cap })),
  };
}

async function evaluate(address, tokenMap) {
  const { solBalance, holdings } = await fetchHoldings(address);
  const prices = await fetchPrices(holdings.map(h => h.mint));
  const valued = holdings.map(h => ({ ...h, v: prices[h.mint] ? h.amount * prices[h.mint].usd : 0 }))
    .sort((a, b) => b.v - a.v);
  const total = valued.reduce((s, x) => s + x.v, 0);
  const top = valued.slice(0, 5).map(x =>
    `${tokenMap[x.mint]?.symbol ?? x.mint.slice(0, 4)} $${Math.round(x.v).toLocaleString()}`).join(', ');
  const memeValue = valued.filter(x =>
    (tokenMap[x.mint]?.categories ?? []).some(c => /meme/i.test(c))).reduce((s, x) => s + x.v, 0);
  const lstValue = valued.filter(x =>
    (tokenMap[x.mint]?.categories ?? []).some(c => /liquid staking/i.test(c))).reduce((s, x) => s + x.v, 0);
  console.log(`${address} total $${Math.round(total).toLocaleString()} sol ${solBalance.toFixed(1)} ` +
    `tokens ${holdings.length} meme% ${total ? Math.round(memeValue / total * 100) : 0} ` +
    `lst% ${total ? Math.round(lstValue / total * 100) : 0} top: ${top}`);
  return { address, solBalance, holdings, prices, total };
}

const { tokenMap, markets } = await buildTokenMap();

if (process.argv.includes('--evaluate')) {
  for (const addr of CANDIDATES) { await evaluate(addr, tokenMap); await sleep(600); }
  process.exit(0);
}

// Chosen after --evaluate (see git history / README): whale, degen, farmer.
const DEMO = JSON.parse(readFileSync(new URL('./demo-wallets.json', import.meta.url), 'utf8'));
const demoWallets = [];
for (const demo of DEMO) {
  const { solBalance, holdings, prices, total } = await evaluate(demo.address, tokenMap);
  const kept = holdings
    .map(h => ({ h, v: prices[h.mint] ? h.amount * prices[h.mint].usd : -1 }))
    .sort((a, b) => b.v - a.v).slice(0, 50).map(x => x.h);
  const liquidity = await fetchLiquidity(
    kept.filter(h => h.mint !== SOL_MINT && prices[h.mint]).slice(0, 12).map(h => h.mint));
  // Enrich metadata for mints outside the CoinGecko map via Jupiter registry,
  // so snapshot mode does not show a wall of "Unknown token".
  const meta = {};
  await mapLimit(kept.filter(h => !tokenMap[h.mint]), 4, async (h) => {
    try {
      const r = await fetch(`https://api.jup.ag/tokens/v2/search?query=${h.mint}`);
      const data = r.ok ? await r.json() : [];
      const hit = data.find(t => t.id === h.mint);
      if (hit) meta[h.mint] = { coingeckoId: null, symbol: hit.symbol, name: hit.name,
        image: hit.icon ?? null, categories: [] };
    } catch { /* stays unknown */ }
  });
  demoWallets.push({ label: demo.label, tagline: demo.tagline, address: demo.address,
    solBalance, holdings: kept, prices, liquidity, meta });
  console.log(`baked ${demo.label}: $${Math.round(total).toLocaleString()} across ${kept.length} positions`);
  await sleep(600);
}

const snapshot = {
  generatedAt: new Date().toISOString(),
  tokenMap,
  pulse: await buildPulse(markets),
  demoWallets,
};
writeFileSync(new URL('../src/data/snapshot.json', import.meta.url), JSON.stringify(snapshot));
console.log(`snapshot written: ${(JSON.stringify(snapshot).length / 1024).toFixed(0)} KiB, ` +
  `${Object.keys(tokenMap).length} tokens, ${demoWallets.length} demo wallets`);
