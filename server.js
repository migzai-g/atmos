import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, env } from './lib/env.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
loadEnv(join(ROOT, '.env'));

const { createCache } = await import('./lib/cache.js');
const { publicError, ProviderError } = await import('./lib/http.js');
const { collect, findProvider } = await import('./providers/index.js');
const { isAllowedImage, MAX_IMAGE_BYTES } = await import('./lib/images.js');
const { fetchWeather, weatherConfigured } = await import('./providers/weather.js');

const PORT = Number(env('PORT')) || 3000;
const PUBLIC_URL = (env('PUBLIC_URL') || `http://localhost:${PORT}`).replace(/\/$/, '');
const PUBLIC_DIR = join(ROOT, 'public');
const remember = createCache();

// ---------------------------------------------------------------- utilidades

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function securityHeaders(res) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function redirect(res, location) {
  res.writeHead(302, { location, 'cache-control': 'no-store' });
  res.end();
}

function clientIp(req) {
  if (env('TRUST_PROXY') === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

// Limite simples por IP (protege suas cotas nas APIs e o proxy de imagens).
const hits = new Map();
function limited(req) {
  const ip = clientIp(req);
  const now = Date.now();
  let h = hits.get(ip);
  if (!h || now > h.reset) {
    h = { count: 0, reset: now + 60_000 };
    hits.set(ip, h);
  }
  h.count += 1;
  return h.count > 600;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, h] of hits) if (now > h.reset) hits.delete(ip);
}, 60_000).unref();

function isAdmin(req, url) {
  const expected = env('ADMIN_TOKEN');
  if (!expected) return false; // seguro por padrão: sem token, rotas /auth ficam fechadas
  const given = String(req.headers['x-admin-token'] || url.searchParams.get('key') || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- proxy de imagens

async function proxyImage(res, raw) {
  const target = isAllowedImage(raw);
  if (!target) return sendJson(res, 400, { error: 'invalid_image_url' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const up = await fetch(target, { signal: ctrl.signal, redirect: 'manual', headers: { 'user-agent': 'Atmosphere/1.0' } });
    const type = up.headers.get('content-type') || '';
    if (!up.ok || !type.startsWith('image/')) return sendJson(res, 404, { error: 'image_unavailable' });
    const buf = Buffer.from(await up.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES) return sendJson(res, 413, { error: 'image_too_large' });
    res.writeHead(200, {
      'content-type': type.split(';')[0],
      'content-length': buf.length,
      'cache-control': 'public, max-age=604800, immutable',
    });
    res.end(buf);
  } catch {
    sendJson(res, 502, { error: 'image_fetch_failed' });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- arquivos estáticos

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = normalize(join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + sep)) return sendJson(res, 403, { error: 'forbidden' });
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: 'not_found' });
  }
}

// ---------------------------------------------------------------- login (OAuth) dos provedores

// state -> { id, verifier, exp }. O state amarra o retorno ao login que NÓS iniciamos (anti-CSRF).
const pendingStates = new Map();
function consumeState(state, id) {
  const p = pendingStates.get(state);
  pendingStates.delete(state);
  return p && p.id === id && p.exp > Date.now() ? p : null;
}
setInterval(() => {
  const now = Date.now();
  for (const [s, p] of pendingStates) if (now > p.exp) pendingStates.delete(s);
}, 60_000).unref();

async function handleAuth(req, res, url) {
  const m = url.pathname.match(/^\/auth\/([a-z0-9-]+)\/(start|callback|disconnect)$/);
  const provider = m && findProvider(m[1]);
  if (!provider?.auth) return sendJson(res, 404, { error: 'not_found' });
  const [, id, action] = m;
  const redirectUri = `${PUBLIC_URL}/auth/${id}/callback`;

  if (action === 'start' && req.method === 'GET') {
    if (!isAdmin(req, url)) return sendJson(res, 403, { error: 'ADMIN_TOKEN ausente ou incorreto.' });
    if (!provider.auth.configured()) {
      return sendJson(res, 400, { error: `${provider.name} não está configurado no .env (veja o README).` });
    }
    // O verifier (PKCE) só existe depois de start(); o state é criado antes para entrar na URL.
    const state = randomBytes(16).toString('hex');
    const { url: authorizeUrl, verifier } = provider.auth.start({ redirectUri, state });
    pendingStates.set(state, { id, verifier, exp: Date.now() + 10 * 60_000 });
    return redirect(res, authorizeUrl);
  }

  if (action === 'callback' && req.method === 'GET') {
    const pending = consumeState(url.searchParams.get('state') || '', id);
    if (!pending) return redirect(res, `/?auth_error=${id}`);
    try {
      await provider.auth.complete(url.searchParams, { redirectUri, verifier: pending.verifier });
      return redirect(res, `/?connected=${id}`);
    } catch (err) {
      console.error(`[atmosphere] falha no login (${id}):`, publicError(err).message);
      return redirect(res, `/?auth_error=${id}`);
    }
  }

  if (action === 'disconnect' && req.method === 'POST') {
    if (!isAdmin(req, url)) return sendJson(res, 403, { error: 'ADMIN_TOKEN ausente ou incorreto.' });
    provider.auth.disconnect();
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 405, { error: 'method_not_allowed' });
}

// ---------------------------------------------------------------- servidor

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (limited(req)) return sendJson(res, 429, { error: 'rate_limited' });

    if (url.pathname.startsWith('/auth/')) return await handleAuth(req, res, url);

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });

    if (url.pathname === '/api/atmosphere') {
      const providers = await collect(remember);
      return sendJson(res, 200, { generatedAt: new Date().toISOString(), providers });
    }

    if (url.pathname === '/api/weather') {
      const query = { lat: url.searchParams.get('lat'), lon: url.searchParams.get('lon') };
      try {
        const lat = Number.parseFloat(query.lat);
        const lon = Number.parseFloat(query.lon);
        const key = weatherConfigured()
          ? 'weather:env'
          : `weather:${Number.isFinite(lat) ? lat.toFixed(2) : 'x'},${Number.isFinite(lon) ? lon.toFixed(2) : 'x'}`;
        const r = await remember(key, 15 * 60_000, () => fetchWeather(query));
        return sendJson(res, 200, { status: 'ok', data: r.value, fetchedAt: new Date(r.at).toISOString(), stale: r.stale });
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'not_configured') {
          return sendJson(res, 200, { status: 'not_configured' });
        }
        return sendJson(res, 200, { status: 'error', error: publicError(err) });
      }
    }

    if (url.pathname === '/img') return await proxyImage(res, url.searchParams.get('u') || '');

    return await serveStatic(res, url.pathname);
  } catch (err) {
    console.error('[atmosphere] erro:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
  }
});

server.listen(PORT, () => {
  console.log(`Atmosphere em ${PUBLIC_URL}`);
  if (!env('ADMIN_TOKEN')) console.log('Dica: defina ADMIN_TOKEN no .env para habilitar a conexão de contas (/auth/*).');
});
