import { useEffect, useState } from 'react';
import { snapshot } from './lib/api.ts';
import { isValidSolanaAddress, shortAddress } from './lib/base58.ts';
import { PulseStrip } from './components/PulseStrip.tsx';
import { WalletView } from './components/WalletView.tsx';

function walletFromHash(): string | null {
  const match = window.location.hash.match(/^#\/wallet\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  return match && isValidSolanaAddress(match[1]) ? match[1] : null;
}

export default function App() {
  const [wallet, setWallet] = useState<string | null>(() => walletFromHash());
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setWallet(walletFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const openWallet = (address: string) => {
    window.location.hash = `/wallet/${address}`;
    setWallet(address);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    if (!isValidSolanaAddress(value)) {
      setInputError('That is not a valid Solana address (base58, 32 bytes).');
      return;
    }
    setInputError(null);
    openWallet(value);
  };

  return (
    <div className="app">
      <header className="topbar">
        <a
          className="logo"
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            window.location.hash = '/';
            setWallet(null);
          }}
        >
          <span className="logo-mark" aria-hidden="true" />
          Wallet X-Ray
        </a>
        <span className="topbar-note">Solana wallet analytics · Powered by CoinGecko</span>
      </header>

      <main>
        <section className="hero">
          <h1>Paste any Solana wallet. Get the story.</h1>
          <p>
            Holdings read live from Solana RPC, every position priced by the CoinGecko API, then
            interpreted: category exposure, concentration, 24h P&amp;L drivers, and whether the
            wallet could actually exit into DEX liquidity.
          </p>
          <form className="search" onSubmit={submit}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Solana wallet address…"
              aria-label="Solana wallet address"
              spellCheck={false}
              autoComplete="off"
            />
            <button className="btn primary" type="submit">
              X-Ray it
            </button>
          </form>
          {inputError && (
            <p className="input-error" role="alert">
              {inputError}
            </p>
          )}
          <div className="demo-row">
            <span className="muted">Or open a live demo wallet:</span>
            {snapshot.demoWallets.map((d) => (
              <button
                key={d.address}
                className="btn chip"
                onClick={() => openWallet(d.address)}
                title={`${d.address} — ${d.tagline}`}
              >
                {d.label} · {shortAddress(d.address)}
              </button>
            ))}
          </div>
        </section>

        {wallet ? (
          <WalletView key={wallet} address={wallet} />
        ) : (
          <>
            <PulseStrip />
            <section className="how">
              <h2>How it works</h2>
              <div className="how-grid">
                <div className="card">
                  <div className="card-title">1 · Wallet truth — Solana RPC</div>
                  <p>
                    Native SOL balance plus every SPL and Token-2022 account, read browser-direct
                    from mainnet RPC. No login, no wallet connection required.
                  </p>
                </div>
                <div className="card">
                  <div className="card-title">2 · Market truth — CoinGecko API</div>
                  <p>
                    Each mint is priced via <code>simple/token_price/solana</code> with 24h change
                    and market cap; exposure buckets come from CoinGecko coin categories; the
                    ecosystem pulse uses <code>coins/markets</code>, <code>coins/categories</code>{' '}
                    and GeckoTerminal trending pools.
                  </p>
                </div>
                <div className="card">
                  <div className="card-title">3 · Exit truth — GeckoTerminal</div>
                  <p>
                    Top-pool DEX liquidity per position feeds a constant-product exit model, so
                    paper value and realizable value are shown side by side — dead bags included.
                  </p>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      <footer>
        <p>
          Data: CoinGecko API (Analyst) + GeckoTerminal onchain endpoints + Solana mainnet RPC.
          Token metadata fallback: Jupiter registry. Not financial advice. Built for the Superteam
          Earn CoinGecko Long Tail Analytics track.
        </p>
      </footer>
    </div>
  );
}
