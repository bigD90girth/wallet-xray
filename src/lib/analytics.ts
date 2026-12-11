import type {
  CategorySlice,
  Holding,
  LiquidityInfo,
  Position,
  PriceInfo,
  TokenMeta,
  WalletSummary,
} from './types.ts';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * Map CoinGecko's free-form category names onto a small set of exposure
 * buckets. Order matters: the first matching rule wins, so specific buckets
 * (liquid staking) are checked before generic ones (DeFi).
 */
const BUCKET_RULES: ReadonlyArray<{ bucket: string; pattern: RegExp }> = [
  { bucket: 'Stablecoins', pattern: /stablecoin/i },
  { bucket: 'Liquid staking', pattern: /liquid staking|staking/i },
  { bucket: 'Memecoins', pattern: /meme/i },
  { bucket: 'AI', pattern: /\bai\b|artificial intelligence/i },
  { bucket: 'Gaming', pattern: /gaming|gamefi|play.to.earn/i },
  { bucket: 'RWA', pattern: /real.world|rwa/i },
  { bucket: 'DeFi', pattern: /defi|decentralized finance|dex|yield|lending|derivatives/i },
  { bucket: 'Infrastructure', pattern: /infrastructure|oracle|storage|compute|depin|layer/i },
  { bucket: 'NFT & culture', pattern: /nft|collectible|culture/i },
];

export function categoryBucket(categories: string[]): string {
  for (const rule of BUCKET_RULES) {
    if (categories.some((c) => rule.pattern.test(c))) return rule.bucket;
  }
  return categories.length > 0 ? 'Other' : 'Uncategorized';
}

/**
 * Estimate what a position would actually realize if sold in full into DEX
 * liquidity. Constant-product model: selling value V (at spot) into a pool
 * whose quote-side reserve is Q returns V * Q / (Q + V). GeckoTerminal
 * reports total reserve (both sides), so Q ≈ reserve / 2 for a balanced
 * pool. We use the top pool only — routing across pools would do slightly
 * better, so this is a conservative floor, which is the honest number to
 * show someone asking "could I actually exit?".
 */
export function exitValueUsd(valueUsd: number, liquidity: LiquidityInfo | null): number | null {
  // GeckoTerminal's total and top-pool reserves occasionally disagree;
  // the smaller figure is the conservative one to model an exit against.
  const reserves = [liquidity?.topPoolReserveUsd, liquidity?.totalReserveUsd]
    .filter((r): r is number => r !== null && r !== undefined && r > 0);
  const reserve = reserves.length ? Math.min(...reserves) : null;
  if (reserve === null || reserve <= 0) return null;
  const quoteSide = reserve / 2;
  return (valueUsd * quoteSide) / (quoteSide + valueUsd);
}

export function buildPositions(
  holdings: Holding[],
  prices: Record<string, PriceInfo>,
  meta: Record<string, TokenMeta>,
  liquidity: Record<string, LiquidityInfo>,
): Position[] {
  const positions: Position[] = holdings.map((h) => {
    const price = prices[h.mint] ?? null;
    const valueUsd = price ? h.amount * price.usd : null;
    const liq = liquidity[h.mint] ?? null;
    const exit = valueUsd !== null ? exitValueUsd(valueUsd, liq) : null;
    const flags: Position['flags'] = [];
    if (!price) flags.push('unpriced');
    if (valueUsd !== null && valueUsd < 1) flags.push('dust');
    const reserve = liq?.totalReserveUsd ?? liq?.topPoolReserveUsd ?? null;
    if (valueUsd !== null && valueUsd >= 1 && reserve !== null && reserve < 1000) {
      flags.push('dead-bag');
    }
    if (valueUsd !== null && exit !== null && valueUsd >= 10 && exit < valueUsd * 0.9) {
      flags.push('thin-exit');
    }
    // 24h P&L implied by price change: value now vs value 24h ago.
    let pnl24hUsd: number | null = null;
    if (valueUsd !== null && price?.change24hPct !== null && price?.change24hPct !== undefined) {
      const pct = price.change24hPct;
      pnl24hUsd = pct <= -100 ? -valueUsd : valueUsd - valueUsd / (1 + pct / 100);
    }
    return {
      mint: h.mint,
      amount: h.amount,
      meta: meta[h.mint] ?? {
        coingeckoId: null,
        symbol: h.mint.slice(0, 4) + '…',
        name: 'Unknown token',
        image: null,
        categories: [],
      },
      price,
      valueUsd,
      weight: 0,
      pnl24hUsd,
      liquidity: liq,
      exitValueUsd: exit,
      flags,
    };
  });

  const total = positions.reduce((sum, p) => sum + (p.valueUsd ?? 0), 0);
  for (const p of positions) {
    p.weight = total > 0 && p.valueUsd !== null ? p.valueUsd / total : 0;
  }
  positions.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return positions;
}

function concentrationLabel(score: number): string {
  if (score >= 75) return 'Extremely concentrated';
  if (score >= 55) return 'Concentrated';
  if (score >= 35) return 'Moderately diversified';
  if (score >= 15) return 'Diversified';
  return 'Very diversified';
}

export function summarize(positions: Position[]): WalletSummary {
  const priced = positions.filter((p) => p.valueUsd !== null);
  const totalValueUsd = priced.reduce((s, p) => s + (p.valueUsd ?? 0), 0);
  const pnl24hUsd = priced.reduce((s, p) => s + (p.pnl24hUsd ?? 0), 0);
  const value24hAgo = totalValueUsd - pnl24hUsd;
  const pnl24hPct = value24hAgo > 0 ? (pnl24hUsd / value24hAgo) * 100 : null;

  const hhi = priced.reduce((s, p) => s + p.weight * p.weight, 0);
  // Scale HHI (1/n .. 1) onto 0..100 so it reads as a score, not a statistic.
  const concentrationScore = Math.round(Math.sqrt(hhi) * 100);
  const top1Share = priced[0]?.weight ?? 0;
  const top5Share = priced.slice(0, 5).reduce((s, p) => s + p.weight, 0);

  const byBucket = new Map<string, number>();
  for (const p of priced) {
    const bucket = p.mint === SOL_MINT ? 'SOL' : categoryBucket(p.meta.categories);
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + (p.valueUsd ?? 0));
  }
  const categories: CategorySlice[] = [...byBucket.entries()]
    .map(([bucket, valueUsd]) => ({
      bucket,
      valueUsd,
      share: totalValueUsd > 0 ? valueUsd / totalValueUsd : 0,
    }))
    .sort((a, b) => b.valueUsd - a.valueUsd);

  // Positions without liquidity data (typically SOL, stables, CEX-listed
  // majors) are counted at full value; only measured DEX exits are haircut.
  const liquidityAdjustedUsd = priced.reduce(
    (s, p) => s + (p.exitValueUsd ?? p.valueUsd ?? 0),
    0,
  );
  const exitHaircutPct =
    totalValueUsd > 0 ? ((totalValueUsd - liquidityAdjustedUsd) / totalValueUsd) * 100 : null;

  const deadBagValueUsd = priced
    .filter((p) => p.flags.includes('dead-bag'))
    .reduce((s, p) => s + (p.valueUsd ?? 0), 0);

  const biggestMovers = [...priced]
    .filter((p) => p.pnl24hUsd !== null)
    .sort((a, b) => Math.abs(b.pnl24hUsd ?? 0) - Math.abs(a.pnl24hUsd ?? 0))
    .slice(0, 5);

  const summary: WalletSummary = {
    totalValueUsd,
    pricedCount: priced.length,
    unpricedCount: positions.length - priced.length,
    pnl24hUsd,
    pnl24hPct,
    hhi,
    concentrationScore,
    concentrationLabel: concentrationLabel(concentrationScore),
    top1Share,
    top5Share,
    categories,
    liquidityAdjustedUsd,
    exitHaircutPct,
    deadBagValueUsd,
    biggestMovers,
    story: [],
  };
  summary.story = buildStory(positions, summary);
  return summary;
}

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function buildStory(positions: Position[], s: WalletSummary): string[] {
  const lines: string[] = [];
  const top = positions.find((p) => p.valueUsd !== null);
  if (top && s.totalValueUsd > 0) {
    lines.push(
      `${pct(s.top1Share)} of this wallet is one position: ${top.meta.symbol}. ` +
        `Top 5 positions are ${pct(s.top5Share)} of value.`,
    );
  }
  const topCat = s.categories[0];
  if (topCat && topCat.share >= 0.25) {
    lines.push(`Biggest exposure is ${topCat.bucket} at ${pct(topCat.share)} of priced value.`);
  }
  if (s.exitHaircutPct !== null && s.exitHaircutPct >= 1) {
    lines.push(
      `Selling everything into DEX liquidity right now would realize about ` +
        `${pct(1 - s.exitHaircutPct / 100)} of paper value — a ${s.exitHaircutPct.toFixed(1)}% exit haircut.`,
    );
  } else if (s.totalValueUsd > 0) {
    lines.push('Exit liquidity looks healthy: measured DEX haircut under 1%.');
  }
  const mover = s.biggestMovers[0];
  if (mover && mover.pnl24hUsd !== null && Math.abs(mover.pnl24hUsd) >= 1) {
    lines.push(
      `${mover.meta.symbol} drove the last 24h: ${mover.pnl24hUsd >= 0 ? '+' : '−'}$${Math.abs(mover.pnl24hUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })} of the move.`,
    );
  }
  if (s.deadBagValueUsd >= 1) {
    lines.push(
      `$${s.deadBagValueUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} sits in dead bags — priced, but under $1k of DEX liquidity behind them.`,
    );
  }
  if (s.unpricedCount > 0) {
    lines.push(
      `${s.unpricedCount} holding${s.unpricedCount === 1 ? '' : 's'} could not be priced by CoinGecko or GeckoTerminal and ${s.unpricedCount === 1 ? 'is' : 'are'} excluded from totals.`,
    );
  }
  return lines;
}
