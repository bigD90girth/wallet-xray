import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Local-dev equivalent of the Cloudflare Pages Function in functions/api/cg:
 * /api/cg/* is fetched from CoinGecko with the key injected server-side.
 * The key is read from .env by Node only and never reaches the client
 * bundle. Production uses the Pages Function with the CG_API_KEY secret.
 */
function coingeckoDevProxy(apiKey: string | undefined): Plugin {
  return {
    name: 'coingecko-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/cg', (req, res) => {
        void (async () => {
          if (!apiKey) {
            res.statusCode = 503;
            res.end(JSON.stringify({ error: 'CG_API_KEY missing from .env' }));
            return;
          }
          try {
            const upstream = await fetch(
              `https://pro-api.coingecko.com/api/v3${req.url ?? ''}`,
              { headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' } },
            );
            res.statusCode = upstream.status;
            res.setHeader('content-type', 'application/json');
            res.end(await upstream.text());
          } catch {
            res.statusCode = 502;
            res.end(JSON.stringify({ error: 'upstream unreachable' }));
          }
        })();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), coingeckoDevProxy(env.CG_API_KEY)],
    build: { target: 'es2022', sourcemap: false },
  };
});
