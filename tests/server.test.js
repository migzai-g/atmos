import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Sobe o servidor de verdade num processo à parte, sem nenhuma conta configurada.
const PORT = 38000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = 'token-de-teste-bem-longo-0123456789';
let child;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atmosphere-srv-'));
  child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      PATH: process.env.PATH,
      PORT: String(PORT),
      PUBLIC_URL: BASE,
      ADMIN_TOKEN: ADMIN,
      SPOTIFY_CLIENT_ID: 'client123',
      ATMOSPHERE_TOKENS_FILE: join(dir, 'tokens.json'),
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/weather`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('servidor não subiu');
});
after(() => child?.kill());

const get = (path, init) => fetch(BASE + path, { redirect: 'manual', ...init });

test('api: sem contas configuradas, cada provedor diz o que falta (sem dados inventados)', async () => {
  const j = await (await get('/api/atmosphere')).json();
  assert.deepEqual(j.providers.map((p) => p.id), ['lastfm', 'spotify', 'letterboxd', 'goodreads']);
  for (const p of j.providers) {
    assert.equal(p.status, 'not_configured', p.id);
    assert.ok(p.setup, p.id);
    assert.equal(p.data, undefined, p.id);
  }
  // nenhum segredo vai para o navegador
  assert.ok(!JSON.stringify(j).includes('client123'));
  assert.ok(!JSON.stringify(j).includes(ADMIN));
});

test('auth: rotas fechadas sem token de admin e 404 para provedor sem login', async () => {
  assert.equal((await get('/auth/spotify/start')).status, 403);
  assert.equal((await get('/auth/spotify/start?key=errado')).status, 403);
  assert.equal((await get('/auth/letterboxd/start?key=' + ADMIN)).status, 404);
  assert.equal((await get('/auth/nao-existe/start')).status, 404);
  assert.equal((await get('/auth/spotify/disconnect', { method: 'POST' })).status, 403);
});

test('auth: start redireciona ao Spotify com PKCE e cookie assinado; callback exige state + cookie', async () => {
  const r = await get('/auth/spotify/start?key=' + ADMIN);
  assert.equal(r.status, 302);
  const u = new URL(r.headers.get('location'));
  assert.equal(u.host, 'accounts.spotify.com');
  assert.equal(u.searchParams.get('redirect_uri'), `${BASE}/auth/spotify/callback`);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  const state = u.searchParams.get('state');
  assert.match(state, /^[0-9a-f]{32}$/);
  const setCookie = r.headers.get('set-cookie');
  assert.match(setCookie, /^atm_oauth=[\w-]+\.[\w-]+; Path=\/auth; HttpOnly; SameSite=Lax/);
  const cookie = setCookie.split(';')[0];
  const bad = '/?auth_error=spotify';

  // sem cookie (outro navegador), state inventado, cookie adulterado ou de outro provedor → recusado
  assert.equal((await get(`/auth/spotify/callback?code=x&state=${state}`)).headers.get('location'), bad);
  assert.equal((await get('/auth/spotify/callback?code=x&state=forjado', { headers: { cookie } })).headers.get('location'), bad);
  assert.equal((await get(`/auth/spotify/callback?code=x&state=${state}`, { headers: { cookie: cookie.slice(0, -2) + 'xx' } })).headers.get('location'), bad);
  assert.equal((await get(`/auth/lastfm/callback?token=x&state=${state}`, { headers: { cookie } })).headers.get('location'), '/?auth_error=lastfm');
  // cookie e state válidos, mas o usuário negou no Spotify → erro público e cookie apagado
  const denied = await get(`/auth/spotify/callback?error=access_denied&state=${state}`, { headers: { cookie } });
  assert.equal(denied.headers.get('location'), bad);
  assert.match(denied.headers.get('set-cookie'), /Max-Age=0/);
});

test('proxy de imagens: só HTTPS e só hosts permitidos (inclui Spotify e Goodreads)', async () => {
  for (const bad of ['http://i.scdn.co/a.jpg', 'https://evil.example/a.jpg', 'https://i.scdn.co.evil.example/a.jpg', 'file:///etc/passwd']) {
    assert.equal((await get('/img?u=' + encodeURIComponent(bad))).status, 400, bad);
  }
});

test('estáticos: cabeçalhos de segurança e sem acesso a arquivos fora de public/', async () => {
  const r = await get('/');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  for (const p of ['/../.env', '/%2e%2e/server.js', '/..%2fpackage.json']) {
    assert.notEqual((await get(p)).status, 200, p);
  }
});
