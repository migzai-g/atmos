import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.ATMOSPHERE_TOKENS_FILE = join(mkdtempSync(join(tmpdir(), 'atmosphere-st-')), 'tokens.json');
const { tokens, usingRedis } = await import('../lib/tokens.js');
const oauth = await import('../lib/oauth-state.js');

const SECRET = 'segredo-de-teste';

test('estado OAuth: cookie assinado aceita só o par provedor+state certo, dentro do prazo', () => {
  const state = oauth.newState();
  const c = oauth.seal({ id: 'spotify', state, verifier: 'ver' }, SECRET);
  assert.equal(oauth.open(c, { id: 'spotify', state }, SECRET).verifier, 'ver');
  assert.equal(oauth.open(c, { id: 'lastfm', state }, SECRET), null); // outro provedor
  assert.equal(oauth.open(c, { id: 'spotify', state: 'outro' }, SECRET), null); // outro state
  assert.equal(oauth.open(c, { id: 'spotify', state }, 'segredo-errado'), null); // outra chave
  assert.equal(oauth.open(c.replace(/^./, 'A'), { id: 'spotify', state }, SECRET), null); // adulterado
  assert.equal(oauth.open(c, { id: 'spotify', state }, ''), null); // sem segredo
  const real = Date.now;
  Date.now = () => real() + 11 * 60_000;
  try { assert.equal(oauth.open(c, { id: 'spotify', state }, SECRET), null); } finally { Date.now = real; } // expirou
  assert.equal(oauth.readCookie('a=1; atm_oauth=xyz; b=2', 'atm_oauth'), 'xyz');
});

test('tokens: backend em arquivo (padrão) guarda, lê e apaga', async () => {
  assert.equal(usingRedis(), false);
  assert.equal(await tokens.get('x'), null);
  await tokens.set('x', { a: 1 });
  assert.deepEqual(await tokens.get('x'), { a: 1 });
  await tokens.delete('x');
  assert.equal(await tokens.get('x'), null);
});

test('tokens: com Upstash Redis configurado, usa a API REST e nunca toca no arquivo', async () => {
  process.env.KV_REST_API_URL = 'https://exemplo.upstash.io/';
  process.env.KV_REST_API_TOKEN = 'tok-redis';
  const store = new Map();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const cmd = JSON.parse(init.body);
    calls.push({ url: String(url), auth: init.headers.authorization, cmd });
    const [op, key, val] = cmd;
    if (op === 'SET') store.set(key, val);
    if (op === 'DEL') store.delete(key);
    return new Response(JSON.stringify({ result: op === 'GET' ? store.get(key) ?? null : 'OK' }), { status: 200 });
  };
  try {
    assert.equal(usingRedis(), true);
    await tokens.set('spotify', { refreshToken: 'R' });
    assert.deepEqual(await tokens.get('spotify'), { refreshToken: 'R' });
    assert.equal(await tokens.get('nada'), null);
    await tokens.delete('spotify');
    assert.equal(await tokens.get('spotify'), null);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  }
  assert.ok(calls.every((c) => c.url === 'https://exemplo.upstash.io' && c.auth === 'Bearer tok-redis'));
  assert.equal(calls[0].cmd[1], 'atmosphere:token:spotify');
  assert.equal(await tokens.get('spotify'), null); // arquivo continua vazio
});
