import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPositions,
  categoryBucket,
  exitValueUsd,
  SOL_MINT,
  summarize,
} from '../src/lib/analytics.ts';
import { isValidSolanaAddress } from '../src/lib/base58.ts';
import type { Holding, LiquidityInfo, PriceInfo, TokenMeta } from '../src/lib/types.ts';

const meta = (symbol: string, categories: string[] = []): TokenMeta => ({
  coingeckoId: symbol.toLowerCase(),
  symbol,
  name: symbol,
  image: null,
  categories,
});
const price = (usd: number, change24hPct: number | null = 0): PriceInfo => ({
  usd,
  change24hPct,
  marketCapUsd: null,
  source: 'coingecko',
});

describe('isValidSolanaAddress', () => {
  it('accepts real addresses', () => {
    assert.equal(isValidSolanaAddress(SOL_MINT), true);
    assert.equal(isValidSolanaAddress('GRV6aYozLxNaH1Yj6T2h2qfEog9ctssas6brwCcbuSK5'), true);
    assert.equal(isValidSolanaAddress('11111111111111111111111111111111'), true);
  });
  it('rejects garbage', () => {
    assert.equal(isValidSolanaAddress(''), false);
    assert.equal(isValidSolanaAddress('hello world'), false);
    assert.equal(isValidSolanaAddress('0OIl'.repeat(11)), false); // non-base58 chars
    assert.equal(isValidSolanaAddress(SOL_MINT + 'extra'), false);
  });
});

describe('categoryBucket', () => {
  it('maps CoinGecko categories to buckets with specific rules first', () => {
    assert.equal(categoryBucket(['Liquid Staking Tokens', 'DeFi']), 'Liquid staking');
    assert.equal(categoryBucket(['Solana Meme Coins']), 'Memecoins');
    assert.equal(categoryBucket(['Stablecoins']), 'Stablecoins');
    assert.equal(categoryBucket(['Solana Ecosystem']), 'Other');
    assert.equal(categoryBucket([]), 'Uncategorized');
  });
});

describe('exitValueUsd', () => {
  const liq = (reserve: number): LiquidityInfo => ({
    totalReserveUsd: reserve,
    topPoolReserveUsd: reserve,
    topPoolName: 'X / SOL',
    topPoolDex: 'raydium',
  });
  it('is near spot value for deep pools and haircuts thin ones', () => {
    assert.ok(exitValueUsd(1000, liq(1_000_000))! > 995);
    // Selling $10k into a $20k pool (quote side $10k) realizes ~$5k.
    assert.ok(Math.abs(exitValueUsd(10_000, liq(20_000))! - 5000) < 1);
    assert.equal(exitValueUsd(1000, null), null);
    assert.equal(exitValueUsd(1000, liq(0)), null);
  });
});

describe('buildPositions + summarize', () => {
  const holdings: Holding[] = [
    { mint: SOL_MINT, amount: 10, decimals: 9 },
    { mint: 'MemeMint1111111111111111111111111111111111', amount: 1_000_000, decimals: 6 },
    { mint: 'DeadMint1111111111111111111111111111111111', amount: 5000, decimals: 6 },
    { mint: 'NoPriceMint11111111111111111111111111111111', amount: 42, decimals: 6 },
  ];
  const prices = {
    [SOL_MINT]: price(100, 10),
    MemeMint1111111111111111111111111111111111: price(0.01, -50),
    DeadMint1111111111111111111111111111111111: price(0.02, 0),
  };
  const metas = {
    [SOL_MINT]: meta('SOL', ['Solana Ecosystem']),
    MemeMint1111111111111111111111111111111111: meta('MEME', ['Solana Meme Coins']),
    DeadMint1111111111111111111111111111111111: meta('DEAD', []),
  };
  const liquidity = {
    MemeMint1111111111111111111111111111111111: {
      totalReserveUsd: 4_000_000,
      topPoolReserveUsd: 2_000_000,
      topPoolName: 'MEME / SOL',
      topPoolDex: 'raydium',
    },
    DeadMint1111111111111111111111111111111111: {
      totalReserveUsd: 200,
      topPoolReserveUsd: 200,
      topPoolName: 'DEAD / SOL',
      topPoolDex: 'orca',
    },
  };

  it('values, weights, flags and sorts positions', () => {
    const positions = buildPositions(holdings, prices, metas, liquidity);
    assert.equal(positions[0].meta.symbol, 'MEME'); // $10,000
    assert.equal(positions[0].valueUsd, 10_000);
    const dead = positions.find((p) => p.meta.symbol === 'DEAD')!;
    assert.ok(dead.flags.includes('dead-bag'));
    assert.ok(dead.flags.includes('thin-exit'));
    const unpriced = positions.find((p) => p.mint.startsWith('NoPrice'))!;
    assert.ok(unpriced.flags.includes('unpriced'));
    assert.equal(unpriced.valueUsd, null);
  });

  it('summarizes totals, P&L, concentration and exposure', () => {
    const summary = summarize(buildPositions(holdings, prices, metas, liquidity));
    assert.equal(summary.totalValueUsd, 10_000 + 1_000 + 100);
    assert.equal(summary.pricedCount, 3);
    assert.equal(summary.unpricedCount, 1);
    // MEME halved: -$10,000 implied; SOL +10%: +$90.9
    assert.ok(Math.abs(summary.pnl24hUsd - (-10_000 + 1000 / 11)) < 1);
    assert.ok(summary.top1Share > 0.9);
    assert.ok(summary.concentrationScore >= 90);
    assert.equal(summary.categories[0].bucket, 'Memecoins');
    assert.equal(summary.deadBagValueUsd, 100);
    assert.ok(summary.liquidityAdjustedUsd < summary.totalValueUsd);
    assert.ok(summary.story.length >= 3);
  });

  it('handles an empty wallet', () => {
    const summary = summarize([]);
    assert.equal(summary.totalValueUsd, 0);
    assert.equal(summary.pnl24hPct, null);
    assert.deepEqual(summary.categories, []);
  });
});
