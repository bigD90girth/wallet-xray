import { useEffect, useState } from 'react';
import { loadPulse, snapshot } from '../lib/api.ts';
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format.ts';
import type { EcosystemPulse } from '../lib/types.ts';

function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">—</span>;
  return <span className={value >= 0 ? 'up' : 'down'}>{fmtPct(value)}</span>;
}

export function SourceTag({ children }: { children: string }) {
  return <span className="source-tag">{children}</span>;
}

export function PulseStrip() {
  const [pulse, setPulse] = useState<EcosystemPulse>(snapshot.pulse);
  const [fromSnapshot, setFromSnapshot] = useState(true);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPulse().then(({ pulse: p, fromSnapshot: snap }) => {
      if (cancelled) return;
      setPulse(p);
      setFromSnapshot(snap);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="pulse" aria-label="Solana ecosystem pulse">
      <div className="pulse-head">
        <h2>Solana ecosystem pulse</h2>
        <SourceTag>CoinGecko · coins/markets + coins/categories · GeckoTerminal trending_pools</SourceTag>
        {loaded && fromSnapshot && (
          <span className="snapshot-badge">snapshot {snapshot.generatedAt.slice(0, 10)}</span>
        )}
      </div>

      <div className="pulse-grid">
        <div className="card">
          <div className="card-title">
            SOL <span className="muted">macro</span>
          </div>
          <div className="big-number">{fmtPrice(pulse.solPriceUsd)}</div>
          <div className="sub">
            24h <Change value={pulse.solChange24hPct} />
          </div>
          <div className="heat">
            {pulse.categories.map((c) => (
              <div key={c.id} className="heat-row">
                <span>{c.name.replace(' Ecosystem', '')}</span>
                <span className="muted">{fmtUsd(c.marketCapUsd, { compact: true })}</span>
                <Change value={c.change24hPct} />
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-title">
            Trending pools <span className="muted">GeckoTerminal</span>
          </div>
          <table className="mini-table">
            <tbody>
              {pulse.trendingPools.map((p) => (
                <tr key={p.poolAddress}>
                  <td>
                    <a
                      href={`https://www.geckoterminal.com/solana/pools/${p.poolAddress}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {p.name}
                    </a>
                  </td>
                  <td className="num">{fmtPrice(p.priceUsd)}</td>
                  <td className="num">
                    <Change value={p.change24hPct} />
                  </td>
                  <td className="num muted">{fmtUsd(p.volume24hUsd, { compact: true })} vol</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-title">
            Ecosystem movers <span className="muted">24h, mcap &gt; $10M</span>
          </div>
          <table className="mini-table">
            <tbody>
              {pulse.topMovers.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.image && <img className="token-icon" src={m.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}{' '}
                    <a href={`https://www.coingecko.com/en/coins/${m.id}`} target="_blank" rel="noreferrer">
                      {m.symbol}
                    </a>{' '}
                    <span className="muted">{m.name}</span>
                  </td>
                  <td className="num">{fmtPrice(m.priceUsd)}</td>
                  <td className="num">
                    <Change value={m.change24hPct} />
                  </td>
                  <td className="num muted">{fmtUsd(m.marketCapUsd, { compact: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
