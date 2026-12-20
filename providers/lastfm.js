import { createHash } from 'node:crypto';
import { env } from '../lib/env.js';
import { getJson, ProviderError } from '../lib/http.js';
import { tokens } from '../lib/tokens.js';
import { createCache } from '../lib/cache.js';

const API = 'https://ws.audioscrobbler.com/2.0/';
const AUTH_URL = 'https://www.last.fm/api/auth/';
const slow = createCache(); // rankings mudam devagar
const PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f'; // estrela cinza padrão do Last.fm

async function credentials() {
  const stored = await tokens.get('lastfm');
  return {
    key: env('LASTFM_API_KEY'),
    secret: env('LASTFM_SHARED_SECRET'),
    user: stored?.username || env('LASTFM_USERNAME'),
    sk: stored?.sessionKey || null,
  };
}

/** Assinatura exigida pelo Last.fm: md5 dos pares ordenados + segredo (sem "format"). */
export function sign(params, secret) {
  const base = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback' && k !== 'api_sig')
    .sort()
    .map((k) => k + params[k])
    .join('');
  return createHash('md5').update(base + secret, 'utf8').digest('hex');
}

function mapError(code, message) {
  switch (code) {
    case 6:
      return new ProviderError('not_found', 'Usuário do Last.fm não encontrado. Confira LASTFM_USERNAME.');
    case 10:
    case 26:
      return new ProviderError('auth', 'Chave de API do Last.fm inválida ou suspensa.');
    case 4:
    case 9:
    case 14:
      return new ProviderError('auth', 'Autorização do Last.fm inválida ou expirada. Conecte a conta de novo.');
    case 17:
      return new ProviderError('auth', 'Perfil privado no Last.fm. Conecte sua conta pelo login (veja o README).');
    case 29:
      return new ProviderError('rate_limit', 'Limite de requisições do Last.fm atingido.');
    default:
      return new ProviderError('upstream', `Last.fm: ${String(message || 'erro desconhecido').slice(0, 120)}`);
  }
}

async function call(method, params, c, { signed = false } = {}) {
  const query = { method, api_key: c.key, ...params };
  if (c.sk) query.sk = c.sk;
  if ((signed || c.sk) && c.secret) query.api_sig = sign(query, c.secret);
  query.format = 'json';
  const json = await getJson(`${API}?${new URLSearchParams(query)}`);
  if (json?.error) throw mapError(json.error, json.message);
  return json;
}

const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);

function pickImage(images) {
  const by = Object.fromEntries(asArray(images).map((i) => [i.size, i['#text']]));
  const url = by.extralarge || by.large || by.medium || by.small || '';
  if (!url || url.includes(PLACEHOLDER_HASH)) return { image: null, imageHD: null };
  // Tenta uma versão maior; o front volta para `image` se ela não existir.
  const imageHD = url.includes('/i/u/300x300/') ? url.replace('/i/u/300x300/', '/i/u/600x600/') : null;
  return { image: url, imageHD };
}

export function normalizeTrack(t) {
  const live = t['@attr']?.nowplaying === 'true';
  const uts = Number(t.date?.uts);
  return {
    title: t.name,
    subtitle: t.artist?.['#text'] ?? t.artist?.name ?? '',
    meta: t.album?.['#text'] || '',
    ...pickImage(t.image),
    url: t.url || null,
    at: live || !uts ? null : new Date(uts * 1000).toISOString(),
    live,
  };
}

export function normalizeData({ recent, artists, albums }) {
  const tracks = asArray(recent?.recenttracks?.track).map(normalizeTrack);
  const now = tracks.find((t) => t.live) || null;
  return {
    now,
    recent: tracks.filter((t) => !t.live).slice(0, 24),
    top: asArray(artists?.topartists?.artist).map((a) => ({
      title: a.name,
      subtitle: `${a.playcount} reproduções`,
      url: a.url || null,
      image: null, // o Last.fm não fornece mais fotos de artistas
    })),
    highlights: asArray(albums?.topalbums?.album).map((a) => ({
      title: a.name,
      subtitle: a.artist?.name || '',
      meta: `${a.playcount} reproduções`,
      url: a.url || null,
      ...pickImage(a.image),
    })),
    topLabel: 'Mais ouvidos nos últimos 30 dias',
  };
}

export default {
  id: 'lastfm',
  name: 'Last.fm',
  kind: 'audio',
  ttl: 20_000,
  setup: 'Defina LASTFM_API_KEY e LASTFM_USERNAME no .env (ou conecte a conta pelo login do Last.fm).',

  async isConfigured() {
    const c = await credentials();
    return Boolean(c.key && c.user);
  },

  async fetch() {
    const c = await credentials();
    const base = { user: c.user };
    const [recent, artists, albums] = await Promise.all([
      call('user.getRecentTracks', { ...base, limit: 30 }, c),
      slow(`lastfm:artists:${c.user}`, 10 * 60_000, () => call('user.getTopArtists', { ...base, period: '1month', limit: 8 }, c)).then((r) => r.value),
      slow(`lastfm:albums:${c.user}`, 10 * 60_000, () => call('user.getTopAlbums', { ...base, period: '1month', limit: 12 }, c)).then((r) => r.value),
    ]);
    return normalizeData({ recent, artists, albums });
  },

  // Contrato genérico de login usado por server.js (/auth/<id>/...)
  auth: {
    configured: () => authConfigured(),
    start: ({ redirectUri, state }) => ({ url: authUrl(`${redirectUri}?state=${state}`) }),
    async complete(query) {
      const token = query.get('token');
      if (!token) throw new ProviderError('auth', 'Retorno do Last.fm incompleto.');
      await completeAuth(token);
    },
    disconnect: () => tokens.delete('lastfm'),
  },
};

// --- Fluxo de login (auth.getToken -> usuário autoriza -> auth.getSession) ---

export function authConfigured() {
  return Boolean(env('LASTFM_API_KEY') && env('LASTFM_SHARED_SECRET'));
}

export function authUrl(callbackUrl) {
  return `${AUTH_URL}?${new URLSearchParams({ api_key: env('LASTFM_API_KEY'), cb: callbackUrl })}`;
}

export async function completeAuth(token) {
  const c = { key: env('LASTFM_API_KEY'), secret: env('LASTFM_SHARED_SECRET'), sk: null };
  const json = await call('auth.getSession', { token }, c, { signed: true });
  const session = json?.session;
  if (!session?.key || !session?.name) throw new ProviderError('auth', 'O Last.fm não devolveu uma sessão válida.');
  await tokens.set('lastfm', { username: session.name, sessionKey: session.key, connectedAt: new Date().toISOString() });
  return session.name;
}

export const disconnect = () => tokens.delete('lastfm');
export const connectedUser = async () => (await tokens.get('lastfm'))?.username || null;
