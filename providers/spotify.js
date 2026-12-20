import { createHash, randomBytes } from 'node:crypto';
import { env } from '../lib/env.js';
import { getJson, getJsonOrEmpty, postForm, ProviderError } from '../lib/http.js';
import { tokens } from '../lib/tokens.js';
import { createCache } from '../lib/cache.js';

/**
 * Spotify Web API (oficial) com OAuth 2.0 Authorization Code + PKCE.
 * PKCE dispensa o "client secret": só o CLIENT_ID fica no .env. Os tokens
 * (access + refresh) ficam em data/tokens.json e são renovados sozinhos.
 */

const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';
const SCOPES = 'user-read-currently-playing user-read-recently-played user-top-read';
const slow = createCache(); // top artistas/faixas mudam devagar: 30 min

const clientId = () => env('SPOTIFY_CLIENT_ID');
const stored = () => tokens.get('spotify'); // assíncrono

// ---------------------------------------------------------------- tokens

let refreshing = null;

async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const t = await stored();
    if (!t?.refreshToken) throw new ProviderError('auth', 'Spotify não conectado. Autorize a conta (veja o README).');
    let json;
    try {
      json = await postForm(`${ACCOUNTS}/api/token`, {
        grant_type: 'refresh_token',
        refresh_token: t.refreshToken,
        client_id: clientId(),
      });
    } catch (err) {
      // 400 invalid_grant = autorização revogada ou expirada
      if (err.code === 'upstream' || err.code === 'auth') {
        throw new ProviderError('auth', 'A autorização do Spotify expirou ou foi revogada. Conecte a conta de novo.');
      }
      throw err;
    }
    if (!json?.access_token) throw new ProviderError('parse', 'O Spotify não devolveu um token válido.');
    const next = {
      ...t,
      accessToken: json.access_token,
      // O Spotify pode rotacionar o refresh token; se vier um novo, guardamos.
      refreshToken: json.refresh_token || t.refreshToken,
      expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    };
    await tokens.set('spotify', next);
    return next;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function accessToken(force = false) {
  const t = await stored();
  if (!t) throw new ProviderError('auth', 'Spotify não conectado. Autorize a conta (veja o README).');
  if (!force && t.accessToken && t.expiresAt - Date.now() > 60_000) return t.accessToken;
  return (await refresh()).accessToken;
}

async function api(path, { allowEmpty = false } = {}, retried = false) {
  const token = await accessToken(retried);
  const get = allowEmpty ? getJsonOrEmpty : getJson;
  try {
    return await get(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
  } catch (err) {
    if (err.code === 'auth' && !retried) return api(path, { allowEmpty }, true); // token pode ter sido revogado
    if (err.code === 'auth') {
      throw new ProviderError('auth', 'O Spotify recusou o acesso. Reconecte a conta; em modo de desenvolvimento, seu usuário precisa estar autorizado no app.');
    }
    throw err;
  }
}

// ---------------------------------------------------------------- normalização

const largest = (images = []) => [...images].sort((a, b) => (b.width || 0) - (a.width || 0));

/** `image` = ~300px (rápida); `imageHD` = maior disponível (capa grande da cena principal). */
function pictures(images) {
  const sorted = largest(images);
  if (!sorted.length) return { image: null, imageHD: null };
  const mid = sorted.find((i) => (i.width || 0) <= 330) || sorted[sorted.length - 1];
  return { image: mid.url, imageHD: sorted[0].url !== mid.url ? sorted[0].url : null };
}

export function normalizeTrack(t, { playedAt = null, live = false } = {}) {
  if (!t) return null;
  const episode = t.type === 'episode';
  return {
    title: t.name,
    subtitle: episode ? t.show?.publisher || t.show?.name || '' : (t.artists || []).map((a) => a.name).join(', '),
    meta: episode ? t.show?.name || '' : t.album?.name || '',
    ...pictures(episode ? t.images || t.show?.images : t.album?.images),
    url: t.external_urls?.spotify || null,
    at: live || !playedAt ? null : new Date(playedAt).toISOString(),
    live,
  };
}

export function normalizeData({ playing, recent, artists, tracks }) {
  const now = playing?.is_playing && playing.item ? normalizeTrack(playing.item, { live: true }) : null;

  const seen = new Set();
  const highlights = [];
  for (const t of tracks?.items || []) {
    const a = t.album;
    if (!a?.id || seen.has(a.id)) continue;
    seen.add(a.id);
    highlights.push({
      title: a.name,
      subtitle: (a.artists || []).map((x) => x.name).join(', '),
      meta: '',
      url: a.external_urls?.spotify || null,
      ...pictures(a.images),
    });
    if (highlights.length >= 12) break;
  }

  return {
    now,
    recent: (recent?.items || [])
      .filter((i) => i.track)
      .map((i) => normalizeTrack(i.track, { playedAt: i.played_at }))
      .slice(0, 24),
    top: (artists?.items || []).map((a) => ({
      title: a.name,
      subtitle: (a.genres || [])[0] || '',
      url: a.external_urls?.spotify || null,
      ...pictures(a.images),
    })),
    highlights,
    topLabel: 'Mais ouvidos nas últimas semanas',
  };
}

// ---------------------------------------------------------------- provedor

export default {
  id: 'spotify',
  name: 'Spotify',
  kind: 'audio',
  ttl: 15_000,

  get setup() {
    return clientId()
      ? 'Spotify configurado, falta autorizar: abra /auth/spotify/start?key=SEU_ADMIN_TOKEN neste site.'
      : 'Defina SPOTIFY_CLIENT_ID (e ADMIN_TOKEN) no .env, registre o redirect URI no painel do Spotify e autorize a conta (veja o README).';
  },

  async isConfigured() {
    return Boolean(clientId() && (await stored())?.refreshToken);
  },

  async fetch() {
    // Cada parte falha sozinha: um 503 em "mais ouvidos" não apaga o que toca agora.
    // Só é erro de verdade se nem "tocando agora" nem "recentes" responderem.
    const errors = {};
    const part = (name, fn) =>
      fn().catch((err) => {
        errors[name] = err;
        console.error(`[atmosphere] spotify/${name}:`, err.code, err.message);
        return undefined;
      });
    const top = (key, path) => () => slow(key, 30 * 60_000, () => api(path)).then((r) => r.value);

    const [playing, recent, artists, tracks] = await Promise.all([
      part('playing', () => api('/me/player/currently-playing', { allowEmpty: true })),
      part('recent', () => api('/me/player/recently-played?limit=30')),
      part('artists', top('spotify:artists', '/me/top/artists?time_range=short_term&limit=8')),
      part('tracks', top('spotify:tracks', '/me/top/tracks?time_range=short_term&limit=40')),
    ]);
    if (errors.playing && errors.recent) throw errors.recent;
    return normalizeData({ playing, recent, artists, tracks });
  },

  // Contrato genérico de login usado por server.js (/auth/<id>/...)
  auth: {
    configured: () => Boolean(clientId()),

    start({ redirectUri, state }) {
      const verifier = randomBytes(48).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      return {
        verifier,
        url: `${ACCOUNTS}/authorize?${new URLSearchParams({
          client_id: clientId(),
          response_type: 'code',
          redirect_uri: redirectUri, // exatamente o cadastrado no painel; sem query string
          scope: SCOPES,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          state,
        })}`,
      };
    },

    /** O Spotify devolve ?code=...&state=... ; sem query string extra no redirect_uri. */
    async complete(query, { redirectUri, verifier }) {
      if (query.get('error')) throw new ProviderError('auth', 'Autorização negada no Spotify.');
      const code = query.get('code');
      if (!code || !verifier) throw new ProviderError('auth', 'Retorno do Spotify incompleto.');
      const json = await postForm(`${ACCOUNTS}/api/token`, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId(),
        code_verifier: verifier,
      });
      if (!json?.access_token || !json?.refresh_token) throw new ProviderError('auth', 'O Spotify não devolveu uma sessão válida.');
      await tokens.set('spotify', {
        accessToken: json.access_token,
        refreshToken: json.refresh_token,
        expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
        scope: json.scope || SCOPES,
        connectedAt: new Date().toISOString(),
      });
    },

    disconnect: () => tokens.delete('spotify'), // assíncrono
  },
};
