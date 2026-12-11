/**
 * CoinGecko proxy for Cloudflare Pages.
 *
 * Why this exists: the Analyst API key must never reach the browser. The SPA
 * calls /api/cg/<endpoint>; this function injects the key from the CG_API_KEY
 * secret, enforces an endpoint allowlist (so the key cannot be abused as a
 * general-purpose CoinGecko relay), and edge-caches responses so judging
 * traffic cannot burn the monthly credit budget.
 */

interface Env {
  CG_API_KEY?: string;
}

const UPSTREAM = 'https://pro-api.coingecko.com/api/v3';

/** Allowlisted endpoint prefixes with their edge-cache TTL in seconds. */
const ALLOWLIST: ReadonlyArray<{ prefix: string; ttl: number }> = [
  { prefix: 'simple/token_price/solana', ttl: 60 },
  { prefix: 'simple/price', ttl: 60 },
  { prefix: 'coins/markets', ttl: 120 },
  { prefix: 'coins/categories', ttl: 300 },
  { prefix: 'search/trending', ttl: 300 },
  { prefix: 'global', ttl: 300 },
  { prefix: 'onchain/networks/solana/trending_pools', ttl: 120 },
  { prefix: 'onchain/networks/solana/new_pools', ttl: 120 },
  { prefix: 'onchain/simple/networks/solana/token_price/', ttl: 60 },
  { prefix: 'onchain/networks/solana/tokens/', ttl: 300 },
];

function matchAllowlist(path: string): number | null {
  for (const entry of ALLOWLIST) {
    if (path === entry.prefix || path.startsWith(entry.prefix)) return entry.ttl;
  }
  return null;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/^\/api\/cg\//, '');
  const ttl = matchAllowlist(path);
  if (ttl === null) {
    return Response.json({ error: 'endpoint not allowed' }, { status: 403 });
  }
  if (!context.env.CG_API_KEY) {
    return Response.json({ error: 'CG_API_KEY secret is not configured' }, { status: 503 });
  }

  // Cache key includes the full query string; the API key itself is never in it.
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstreamUrl = `${UPSTREAM}/${path}${url.search}`;
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { 'x-cg-pro-api-key': context.env.CG_API_KEY, accept: 'application/json' },
    });
  } catch {
    return Response.json({ error: 'upstream unreachable' }, { status: 502 });
  }

  const body = await upstream.text();
  const response = new Response(body, {
    status: upstream.status,
    headers: {
      'content-type': 'application/json',
      // Only cache successful reads; errors must stay fresh so the client can
      // fall back to its baked snapshot and retry later.
      'cache-control':
        upstream.status === 200
          ? `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 5}`
          : 'no-store',
      'x-wallet-xray-source': 'coingecko-proxy',
    },
  });
  if (upstream.status === 200) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return response;
};
