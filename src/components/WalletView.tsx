import { useEffect, useMemo, useState } from 'react';
import { buildPositions, summarize } from '../lib/analytics.ts';
import { loadWallet, type WalletData } from '../lib/api.ts';
import { shortAddress } from '../lib/base58.ts';
import { fmtAmount, fmtPct, fmtPrice, fmtShare, fmtUsd } from '../lib/format.ts';
import type { Position } from '../lib/types.ts';
import { SourceTag } from './PulseStrip.tsx';

const BUCKET_COLORS: Record<string, string> = {
  SOL: '#9945ff',
  Stablecoins: '#26a17b',
  Memecoins: '#f0b90b',
  DeFi: '#14f195',
  'Liquid staking': '#00c2ff',
  AI: '#ff5c8a',
  Gaming: '#ff8a3d',
  RWA: '#c9a227',
  Infrastructure: '#7c8cff',
  'NFT & culture': '#e879f9',
  Other: '#8b93a7',
  Uncategorized: '#565d73',
};

function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">—</span>;
  return <span className={value >= 0 ? 'up' : 'down'}>{fmtPct(value)}</span>;
}

function FlagBadges({ position }: { position: Position }) {
  return (
    <>
      {position.flags.includes('dead-bag') && <span className="flag flag-dead">dead bag</span>}
      {position.flags.includes('thin-exit') && <span className="flag flag-thin">thin exit</span>}
      {position.flags.includes('unpriced') && <span className="flag">unpriced</span>}
      {position.flags.includes('dust') && <span className="flag">dust</span>}
    </>
  );
}

export function WalletView({ address }: { address: string }) {
  const [data, setData] = useState<WalletData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    // Parent remounts this view per address (key prop), so state starts clean.
    let cancelled = false;
    loadWallet(address)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `Could not load this wallet (${err.message}). Public RPC may be rate-limiting — wait a few seconds and retry.`
              : 'Could not load this wallet.',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [address]);

  const positions = useMemo(
    () => (data ? buildPositions(data.holdings, data.prices, data.meta, data.liquidity) : []),
    [data],
  );
  const summary = useMemo(() => summarize(positions), [positions]);

  if (error) {
    return (
      <section className="card error-card" role="alert">
        <h2>Wallet failed to load</h2>
        <p>{error}</p>
        <button className="btn" onClick={() => window.location.reload()}>
          Retry
        </button>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="card loading-card" aria-busy="true">
        <div className="spinner" />
        <p>
          Reading holdings from Solana RPC, pricing every mint via CoinGecko, checking DEX exit
          liquidity on GeckoTerminal…
        </p>
      </section>
    );
  }

  const visible = showAll ? positions : positions.slice(0, 15);

  return (
    <section className="wallet" aria-label={`Wallet ${address}`}>
      <div className="wallet-head">
        <div>
          <h2>
            Wallet X-Ray{' '}
            <a
              className="mono addr"
              href={`https://solscan.io/account/${address}`}
              target="_blank"
              rel="noreferrer"
              title={address}
            >
              {shortAddress(address)}
            </a>
          </h2>
          <SourceTag>
            Solana RPC getTokenAccountsByOwner · CoinGecko simple/token_price/solana · GeckoTerminal
            tokens/top_pools
          </SourceTag>
        </div>
        {data.fromSnapshot && (
          <span className="snapshot-badge">
            snapshot {data.snapshotAt?.slice(0, 16).replace('T', ' ')} UTC — live APIs unreachable
          </span>
        )}
      </div>

      {positions.length === 0 ? (
        <div className="card">
          <p>This wallet holds no SOL and no tokens. Nothing to X-ray.</p>
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="card stat">
              <div className="stat-label">Total value</div>
              <div className="big-number">{fmtUsd(summary.totalValueUsd)}</div>
              <div className="sub">
                {summary.pricedCount} priced · {summary.unpricedCount} unpriced ·{' '}
                {fmtAmount(data.solBalance)} SOL native
              </div>
            </div>
            <div className="card stat">
              <div className="stat-label">24h P&amp;L (implied)</div>
              <div className={`big-number ${summary.pnl24hUsd >= 0 ? 'up' : 'down'}`}>
                {summary.pnl24hUsd >= 0 ? '+' : '−'}
                {fmtUsd(Math.abs(summary.pnl24hUsd))}
              </div>
              <div className="sub">
                <Change value={summary.pnl24hPct} /> across priced positions
              </div>
            </div>
            <div className="card stat">
              <div className="stat-label">Concentration score</div>
              <div className="big-number">{summary.concentrationScore}/100</div>
              <div className="sub">
                {summary.concentrationLabel} · top 1 {fmtShare(summary.top1Share)} · top 5{' '}
                {fmtShare(summary.top5Share)}
              </div>
              <div className="meter">
                <div
                  className="meter-fill"
                  style={{ width: `${summary.concentrationScore}%` }}
                />
              </div>
            </div>
            <div className="card stat">
              <div className="stat-label">Liquidity-adjusted value</div>
              <div className="big-number">{fmtUsd(summary.liquidityAdjustedUsd)}</div>
              <div className="sub">
                {summary.exitHaircutPct !== null
                  ? `${summary.exitHaircutPct.toFixed(1)}% haircut to exit into DEX pools now`
                  : 'no DEX exit data'}
              </div>
            </div>
          </div>

          <div className="card story">
            <div className="card-title">The story</div>
            <ul>
              {summary.story.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div className="two-col">
            <div className="card">
              <div className="card-title">
                Category exposure <SourceTag>CoinGecko coin categories</SourceTag>
              </div>
              <div className="exposure-bar" role="img" aria-label="Category exposure bar">
                {summary.categories.map((c) => (
                  <div
                    key={c.bucket}
                    style={{
                      width: `${Math.max(c.share * 100, 0.5)}%`,
                      background: BUCKET_COLORS[c.bucket] ?? BUCKET_COLORS.Other,
                    }}
                    title={`${c.bucket} ${fmtShare(c.share)}`}
                  />
                ))}
              </div>
              <table className="mini-table">
                <tbody>
                  {summary.categories.map((c) => (
                    <tr key={c.bucket}>
                      <td>
                        <span
                          className="dot"
                          style={{ background: BUCKET_COLORS[c.bucket] ?? BUCKET_COLORS.Other }}
                        />
                        {c.bucket}
                      </td>
                      <td className="num">{fmtUsd(c.valueUsd, { compact: true })}</td>
                      <td className="num">{fmtShare(c.share)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-title">
                Biggest 24h movers <SourceTag>CoinGecko usd_24h_change</SourceTag>
              </div>
              <table className="mini-table">
                <tbody>
                  {summary.biggestMovers.map((p) => (
                    <tr key={p.mint}>
                      <td>
                        {p.meta.image && (
                          <img className="token-icon" src={p.meta.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        )}{' '}
                        {p.meta.symbol}
                      </td>
                      <td className="num">
                        <Change value={p.price?.change24hPct ?? null} />
                      </td>
                      <td className="num">
                        <span className={(p.pnl24hUsd ?? 0) >= 0 ? 'up' : 'down'}>
                          {(p.pnl24hUsd ?? 0) >= 0 ? '+' : '−'}
                          {fmtUsd(Math.abs(p.pnl24hUsd ?? 0), { compact: true })}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {summary.biggestMovers.length === 0 && (
                    <tr>
                      <td className="muted">No 24h change data for these positions.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <p className="footnote">
                Exit estimates use a constant-product model against the deepest GeckoTerminal
                pool per token — a conservative floor, before routing across pools.
              </p>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              Positions ({positions.length}
              {data.truncated ? ', top 50 by value' : ''}){' '}
              <SourceTag>priced by CoinGecko · liquidity by GeckoTerminal</SourceTag>
            </div>
            <div className="table-scroll">
              <table className="positions">
                <thead>
                  <tr>
                    <th>Token</th>
                    <th className="num">Amount</th>
                    <th className="num">Price</th>
                    <th className="num">24h</th>
                    <th className="num">Value</th>
                    <th className="num">Weight</th>
                    <th className="num">DEX liquidity</th>
                    <th className="num">Exit value</th>
                    <th>Links</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.mint}>
                      <td>
                        <div className="token-cell">
                          {p.meta.image ? (
                            <img className="token-icon" src={p.meta.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                          ) : (
                            <span className="token-icon placeholder">{p.meta.symbol.slice(0, 1)}</span>
                          )}
                          <div>
                            <div>
                              <strong>{p.meta.symbol}</strong> <FlagBadges position={p} />
                            </div>
                            <div className="muted small">{p.meta.name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="num">{fmtAmount(p.amount)}</td>
                      <td className="num">
                        {fmtPrice(p.price?.usd)}
                        {p.price?.source === 'geckoterminal' && (
                          <div className="muted small">via GeckoTerminal</div>
                        )}
                      </td>
                      <td className="num">
                        <Change value={p.price?.change24hPct ?? null} />
                      </td>
                      <td className="num">{fmtUsd(p.valueUsd)}</td>
                      <td className="num">{p.valueUsd !== null ? fmtShare(p.weight) : '—'}</td>
                      <td className="num">
                        {fmtUsd(p.liquidity?.totalReserveUsd, { compact: true })}
                        {p.liquidity?.topPoolDex && (
                          <div className="muted small">{p.liquidity.topPoolDex}</div>
                        )}
                      </td>
                      <td className="num">{fmtUsd(p.exitValueUsd)}</td>
                      <td className="links">
                        <a
                          href={`https://solscan.io/token/${p.mint}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Solscan
                        </a>
                        {p.meta.coingeckoId && (
                          <a
                            href={`https://www.coingecko.com/en/coins/${p.meta.coingeckoId}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            CoinGecko
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {positions.length > 15 && (
              <button className="btn ghost" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show top 15' : `Show all ${positions.length} positions`}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
