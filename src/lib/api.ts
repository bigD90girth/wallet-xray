import { SOL_MINT } from './analytics.ts';
import type {
  CategoryHeat,
  EcosystemPulse,
  Holding,
  LiquidityInfo,
  PriceInfo,
  Snapshot,
  TokenMeta,
  TrendingPool,
} from './types.ts';
import snapshotJson from '../data/snapshot.json';

export const snapshot = snapshotJson as unknown as Snapshot;

const RPC_URL = 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const MAX_POSITIONS = 50;
const LIQUIDITY_POSITIONS = 12;

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** All CoinGecko traffic goes through the Pages proxy; the key stays server-side. */
function cg<T>(path: string): Promise<T> {
  return fetchJson<T>(`/api/cg/${path}`);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------------------------------------------------------------- RPC ----

interface RpcResponse<T> {
  result?: T;
  error?: { code: number; message: string };
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  // Public RPC rate-limits per IP; a judge's browser is a fresh IP, but a
  // couple of spaced retries turn transient 429s into successful loads.
  let lastError: Error = new Error('RPC failed');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const body = await fetchJson<RpcResponse<T>>(RPC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
      if (body.result === undefined) throw new Error(`RPC ${method}: empty result`);
      return body.result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < 2) await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw lastError;
}

interface ParsedTokenAccount {
  account: {
    data: {
      parsed: {
        info: {
          mint: string;
          tokenAmount: { uiAmount: number | null; decimals: number };
        };
      };
    };
  };
}

export async function fetchHoldings(address: string): Promise<{ solBalance: number; holdings: Holding[] }> {
  const [balance, classic, token2022] = await Promise.all([
    rpc<{ value: number }>('getBalance', [address]),
    rpc<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [
      address,
      { programId: TOKEN_PROGRAM },
      { encoding: 'jsonParsed' },
    ]),
    rpc<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [
      address,
      { programId: TOKEN_2022_PROGRAM },
      { encoding: 'jsonParsed' },
    ]).catch(() => ({ value: [] as ParsedTokenAccount[] })),
  ]);

  const byMint = new Map<string, Holding>();
  for (const entry of [...classic.value, ...token2022.value]) {
    const { mint, tokenAmount } = entry.account.data.parsed.info;
    const amount = tokenAmount.uiAmount ?? 0;
    if (amount <= 0) continue;
    const existing = byMint.get(mint);
    if (existing) existing.amount += amount;
    else byMint.set(mint, { mint, amount, decimals: tokenAmount.decimals });
  }

  const solBalance = balance.value / 1e9;
  // Native and wrapped SOL are one economic position; merge them so the
  // story does not split SOL across two rows.
  if (solBalance > 0) {
    const wrapped = byMint.get(SOL_MINT);
    if (wrapped) wrapped.amount += solBalance;
    else byMint.set(SOL_MINT, { mint: SOL_MINT, amount: solBalance, decimals: 9 });
  }
  const holdings = [...byMint.values()];
  return { solBalance, holdings };
}

// ------------------------------------------------------------- Pricing ----

type TokenPriceResponse = Record<
  string,
  { usd?: number; usd_24h_change?: number; usd_market_cap?: number }
>;

export async function fetchPrices(mints: string[]): Promise<Record<string, PriceInfo>> {
  const prices: Record<string, PriceInfo> = {};
  // CoinGecko simple/token_price/solana — the pricing workhorse, batched by mint.
  await mapLimit(chunk(mints, 100), 3, async (batch) => {
    const data = await cg<TokenPriceResponse>(
      `simple/token_price/solana?contract_addresses=${batch.join(',')}` +
        `&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`,
    );
    for (const [mint, info] of Object.entries(data)) {
      if (typeof info.usd === 'number') {
        prices[mint] = {
          usd: info.usd,
          change24hPct: info.usd_24h_change ?? null,
          marketCapUsd: info.usd_market_cap ?? null,
          source: 'coingecko',
        };
      }
    }
  });

  // Long-tail mints CoinGecko hasn't listed can still trade on DEXes;
  // GeckoTerminal prices them so they are not silently dropped.
  const missing = mints.filter((m) => !prices[m]);
  if (missing.length > 0) {
    await mapLimit(chunk(missing, 100), 3, async (batch) => {
      try {
        const data = await cg<{ data: { attributes: { token_prices: Record<string, string> } } }>(
          `onchain/simple/networks/solana/token_price/${batch.join(',')}`,
        );
        for (const [mint, raw] of Object.entries(data.data.attributes.token_prices)) {
          const usd = Number(raw);
          if (Number.isFinite(usd) && usd > 0) {
            prices[mint] = { usd, change24hPct: null, marketCapUsd: null, source: 'geckoterminal' };
          }
        }
      } catch {
        // Unpriced bucket in the UI reports these honestly.
      }
    });
  }
  return prices;
}

// ------------------------------------------------------------ Metadata ----

const metaCache = new Map<string, TokenMeta>();

/**
 * Metadata resolution order: baked CoinGecko map (top Solana-ecosystem coins
 * with categories) → Jupiter token registry (name/symbol/logo for long tail).
 * Categories only exist in the baked map, which is why exposure buckets for
 * obscure tokens read "Uncategorized" instead of guessing.
 */
export async function fetchMeta(mints: string[]): Promise<Record<string, TokenMeta>> {
  const out: Record<string, TokenMeta> = {};
  const unknown: string[] = [];
  for (const mint of mints) {
    const baked = snapshot.tokenMap[mint];
    if (baked) out[mint] = baked;
    else if (metaCache.has(mint)) out[mint] = metaCache.get(mint)!;
    else unknown.push(mint);
  }
  await mapLimit(unknown.slice(0, 40), 4, async (mint) => {
    try {
      const data = await fetchJson<Array<{ id: string; name: string; symbol: string; icon?: string }>>(
        `https://api.jup.ag/tokens/v2/search?query=${mint}`,
        undefined,
        8000,
      );
      const hit = data.find((t) => t.id === mint);
      if (hit) {
        const meta: TokenMeta = {
          coingeckoId: null,
          symbol: hit.symbol,
          name: hit.name,
          image: hit.icon ?? null,
          categories: [],
        };
        metaCache.set(mint, meta);
        out[mint] = meta;
      }
    } catch {
      // Fall through to truncated-mint label in buildPositions.
    }
  });
  return out;
}

// ----------------------------------------------------------- Liquidity ----

interface GeckoTokenResponse {
  data: {
    attributes: {
      total_reserve_in_usd?: string;
      coingecko_coin_id?: string | null;
      name?: string;
      symbol?: string;
      image_url?: string;
    };
  };
  included?: Array<{
    type: string;
    attributes: { name?: string; reserve_in_usd?: string; dex_id?: string };
  }>;
}

export async function fetchLiquidity(mints: string[]): Promise<Record<string, LiquidityInfo>> {
  const out: Record<string, LiquidityInfo> = {};
  await mapLimit(mints, 4, async (mint) => {
    try {
      const data = await cg<GeckoTokenResponse>(
        `onchain/networks/solana/tokens/${mint}?include=top_pools`,
      );
      const pools = (data.included ?? []).filter((i) => i.type === 'pool');
      const top = pools
        .map((p) => ({
          name: p.attributes.name ?? null,
          dex: p.attributes.dex_id ?? null,
          reserve: Number(p.attributes.reserve_in_usd),
        }))
        .filter((p) => Number.isFinite(p.reserve))
        .sort((a, b) => b.reserve - a.reserve)[0];
      out[mint] = {
        totalReserveUsd: Number(data.data.attributes.total_reserve_in_usd) || null,
        topPoolReserveUsd: top?.reserve ?? null,
        topPoolName: top?.name ?? null,
        topPoolDex: top?.dex ?? null,
      };
    } catch {
      // No DEX presence is itself a signal; analytics treats it as unknown.
    }
  });
  return out;
}

// --------------------------------------------------------- Wallet load ----

export interface WalletData {
  address: string;
  solBalance: number;
  holdings: Holding[];
  prices: Record<string, PriceInfo>;
  meta: Record<string, TokenMeta>;
  liquidity: Record<string, LiquidityInfo>;
  /** True when served from the baked snapshot instead of live APIs. */
  fromSnapshot: boolean;
  snapshotAt: string | null;
  truncated: boolean;
}

export async function loadWallet(address: string): Promise<WalletData> {
  try {
    const { solBalance, holdings } = await fetchHoldings(address);
    const prices = await fetchPrices(holdings.map((h) => h.mint));

    // Cap the displayed set at the top positions by value; pricing thousands
    // of dust accounts (CEX wallets) would waste credits and bury the story.
    const valued = holdings
      .map((h) => ({ h, v: prices[h.mint] ? h.amount * prices[h.mint].usd : -1 }))
      .sort((a, b) => b.v - a.v);
    const kept = valued.slice(0, MAX_POSITIONS).map((x) => x.h);
    const truncated = holdings.length > MAX_POSITIONS;

    const meta = await fetchMeta(kept.map((h) => h.mint));
    const liquidityMints = kept
      .filter((h) => h.mint !== SOL_MINT && prices[h.mint])
      .slice(0, LIQUIDITY_POSITIONS)
      .map((h) => h.mint);
    const liquidity = await fetchLiquidity(liquidityMints);

    return {
      address,
      solBalance,
      holdings: kept,
      prices,
      meta,
      liquidity,
      fromSnapshot: false,
      snapshotAt: null,
      truncated,
    };
  } catch (err) {
    // Demo wallets must never dead-end: if live APIs fail (rate limit, key
    // access ended), serve the baked snapshot with a visible label.
    const demo = snapshot.demoWallets.find((w) => w.address === address);
    if (demo) {
      return {
        address,
        solBalance: demo.solBalance,
        holdings: demo.holdings,
        prices: demo.prices,
        meta: { ...snapshot.tokenMap, ...demo.meta },
        liquidity: demo.liquidity,
        fromSnapshot: true,
        snapshotAt: snapshot.generatedAt,
        truncated: false,
      };
    }
    throw err;
  }
}

// -------------------------------------------------------------- Pulse -----

interface TrendingPoolsResponse {
  data: Array<{
    attributes: {
      name: string;
      address: string;
      base_token_price_usd?: string;
      price_change_percentage?: { h24?: string };
      volume_usd?: { h24?: string };
      reserve_in_usd?: string;
    };
    relationships?: { base_token?: { data?: { id?: string } } };
  }>;
}

interface CategoriesResponse {
  id: string;
  name: string;
  market_cap: number | null;
  market_cap_change_24h: number | null;
  volume_24h: number | null;
}

interface MarketsResponse {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  current_price: number;
  price_change_percentage_24h_in_currency?: number | null;
  market_cap: number | null;
}

const PULSE_CATEGORIES = [
  'solana-ecosystem',
  'solana-meme-coins',
  'decentralized-finance-defi',
  'liquid-staking-tokens',
  'artificial-intelligence',
  'gaming',
  'real-world-assets-rwa',
  'depin',
];

export async function loadPulse(): Promise<{ pulse: EcosystemPulse; fromSnapshot: boolean }> {
  try {
    const [pools, categories, markets, sol] = await Promise.all([
      cg<TrendingPoolsResponse>('onchain/networks/solana/trending_pools?page=1'),
      cg<CategoriesResponse[]>('coins/categories'),
      cg<MarketsResponse[]>(
        'coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc' +
          '&per_page=50&page=1&price_change_percentage=24h',
      ),
      cg<Record<string, { usd: number; usd_24h_change?: number }>>(
        'simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true',
      ),
    ]);

    const trendingPools: TrendingPool[] = pools.data.slice(0, 8).map((p) => {
      const baseId = p.relationships?.base_token?.data?.id ?? '';
      return {
        name: p.attributes.name,
        baseSymbol: p.attributes.name.split('/')[0]?.trim() ?? p.attributes.name,
        priceUsd: Number(p.attributes.base_token_price_usd) || null,
        change24hPct: Number(p.attributes.price_change_percentage?.h24) || null,
        volume24hUsd: Number(p.attributes.volume_usd?.h24) || null,
        reserveUsd: Number(p.attributes.reserve_in_usd) || null,
        poolAddress: p.attributes.address,
        baseMint: baseId.startsWith('solana_') ? baseId.slice('solana_'.length) : null,
      };
    });

    const heat: CategoryHeat[] = PULSE_CATEGORIES.map((id) => categories.find((c) => c.id === id))
      .filter((c): c is CategoriesResponse => c !== undefined && c.market_cap !== null)
      .map((c) => ({
        id: c.id,
        name: c.name,
        marketCapUsd: c.market_cap,
        change24hPct: c.market_cap_change_24h,
        volume24hUsd: c.volume_24h,
      }));

    const topMovers = [...markets]
      .filter((m) => m.price_change_percentage_24h_in_currency != null && (m.market_cap ?? 0) > 10_000_000)
      .sort(
        (a, b) =>
          Math.abs(b.price_change_percentage_24h_in_currency ?? 0) -
          Math.abs(a.price_change_percentage_24h_in_currency ?? 0),
      )
      .slice(0, 6)
      .map((m) => ({
        id: m.id,
        symbol: m.symbol.toUpperCase(),
        name: m.name,
        image: m.image,
        priceUsd: m.current_price,
        change24hPct: m.price_change_percentage_24h_in_currency ?? null,
        marketCapUsd: m.market_cap,
      }));

    return {
      pulse: {
        solPriceUsd: sol.solana?.usd ?? null,
        solChange24hPct: sol.solana?.usd_24h_change ?? null,
        trendingPools,
        categories: heat,
        topMovers,
      },
      fromSnapshot: false,
    };
  } catch {
    return { pulse: snapshot.pulse, fromSnapshot: true };
  }
}
