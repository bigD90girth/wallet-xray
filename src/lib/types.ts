export interface Holding {
  mint: string;
  /** UI amount (already divided by decimals). */
  amount: number;
  decimals: number;
}

export interface TokenMeta {
  coingeckoId: string | null;
  symbol: string;
  name: string;
  image: string | null;
  categories: string[];
}

export interface PriceInfo {
  usd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
  /** Which source priced this position — shown in the UI for honesty. */
  source: 'coingecko' | 'geckoterminal';
}

export interface LiquidityInfo {
  /** Total DEX reserve across pools, USD (GeckoTerminal total_reserve_in_usd). */
  totalReserveUsd: number | null;
  /** Largest single pool reserve, USD. */
  topPoolReserveUsd: number | null;
  topPoolName: string | null;
  topPoolDex: string | null;
}

export interface Position {
  mint: string;
  amount: number;
  meta: TokenMeta;
  price: PriceInfo | null;
  valueUsd: number | null;
  /** Share of priced portfolio value, 0..1. */
  weight: number;
  /** Estimated USD P&L over 24h implied by the 24h price change. */
  pnl24hUsd: number | null;
  liquidity: LiquidityInfo | null;
  /** Estimated realizable USD if the whole position were sold into DEX pools. */
  exitValueUsd: number | null;
  flags: Array<'unpriced' | 'dead-bag' | 'thin-exit' | 'dust'>;
}

export interface CategorySlice {
  bucket: string;
  valueUsd: number;
  share: number;
}

export interface WalletSummary {
  totalValueUsd: number;
  pricedCount: number;
  unpricedCount: number;
  pnl24hUsd: number;
  pnl24hPct: number | null;
  /** Herfindahl index over priced weights, 0..1. */
  hhi: number;
  concentrationScore: number; // 0..100, higher = more concentrated
  concentrationLabel: string;
  top1Share: number;
  top5Share: number;
  categories: CategorySlice[];
  /** Sum of exit estimates for positions with liquidity data + full value for the rest. */
  liquidityAdjustedUsd: number;
  exitHaircutPct: number | null;
  deadBagValueUsd: number;
  biggestMovers: Position[];
  story: string[];
}

export interface TrendingPool {
  name: string;
  baseSymbol: string;
  priceUsd: number | null;
  change24hPct: number | null;
  volume24hUsd: number | null;
  reserveUsd: number | null;
  poolAddress: string;
  baseMint: string | null;
}

export interface CategoryHeat {
  id: string;
  name: string;
  marketCapUsd: number | null;
  change24hPct: number | null;
  volume24hUsd: number | null;
}

export interface EcosystemPulse {
  solPriceUsd: number | null;
  solChange24hPct: number | null;
  trendingPools: TrendingPool[];
  categories: CategoryHeat[];
  topMovers: Array<{
    id: string;
    symbol: string;
    name: string;
    image: string | null;
    priceUsd: number;
    change24hPct: number | null;
    marketCapUsd: number | null;
  }>;
}

export interface DemoWallet {
  label: string;
  tagline: string;
  address: string;
  solBalance: number;
  holdings: Holding[];
  prices: Record<string, PriceInfo>;
  liquidity: Record<string, LiquidityInfo>;
  /** Jupiter-enriched metadata for mints outside the baked CoinGecko map. */
  meta: Record<string, TokenMeta>;
}

export interface Snapshot {
  generatedAt: string;
  tokenMap: Record<string, TokenMeta>;
  pulse: EcosystemPulse;
  demoWallets: DemoWallet[];
}
