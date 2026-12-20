import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Cofre de tokens isolado: os testes nunca tocam em data/tokens.json.
const dir = mkdtempSync(join(tmpdir(), 'atmosphere-'));
process.env.ATMOSPHERE_TOKENS_FILE = join(dir, 'tokens.json');
process.env.SPOTIFY_CLIENT_ID = 'client123';

const { default: spotify, normalizeData } = await import('../providers/spotify.js');
const { parseShelf } = await import('../providers/goodreads.js');
const { tokens } = await import('../lib/tokens.js');

// Respostas abaixo só existem para testar os parsers; o site nunca as usa.
const track = (name, artist, album, imgs) => ({
  type: 'track',
  name,
  artists: [{ name: artist }, { name: 'Convidada' }],
  album: { id: `id-${album}`, name: album, artists: [{ name: artist }], images: imgs, external_urls: { spotify: `https://open.spotify.com/album/${album}` } },
  external_urls: { spotify: `https://open.spotify.com/track/${name}` },
});
const IMGS = [{ url: 'https://i.scdn.co/image/big', width: 640 }, { url: 'https://i.scdn.co/image/mid', width: 300 }, { url: 'https://i.scdn.co/image/small', width: 64 }];

test('spotify: normaliza tocando agora, recentes, artistas (com foto) e álbuns únicos', () => {
  const d = normalizeData({
    playing: { is_playing: true, item: track('Agora', 'Banda', 'Disco A', IMGS) },
    recent: { items: [{ played_at: '2026-12-20T14:00:00Z', track: track('Antes', 'Banda', 'Disco A', IMGS) }] },
    artists: { items: [{ name: 'Banda', genres: ['dream pop'], images: IMGS, external_urls: { spotify: 'https://open.spotify.com/artist/x' } }] },
    tracks: { items: [track('t1', 'Banda', 'Disco A', IMGS), track('t2', 'Banda', 'Disco A', IMGS), track('t3', 'Outra', 'Disco B', IMGS)] },
  });
  assert.equal(d.now.live, true);
  assert.equal(d.now.title, 'Agora');
  assert.equal(d.now.subtitle, 'Banda, Convidada');
  assert.equal(d.now.image, 'https://i.scdn.co/image/mid'); // ~300px para listas
  assert.equal(d.now.imageHD, 'https://i.scdn.co/image/big'); // 640px para a capa principal
  assert.equal(d.recent[0].at, '2026-12-20T14:00:00.000Z');
  assert.equal(d.recent[0].live, false);
  assert.equal(d.top[0].image, 'https://i.scdn.co/image/mid');
  assert.equal(d.top[0].subtitle, 'dream pop');
  assert.deepEqual(d.highlights.map((h) => h.title), ['Disco A', 'Disco B']); // álbum repetido some
});

test('spotify: pausado ou sem nada tocando não vira "ao vivo"', () => {
  assert.equal(normalizeData({ playing: { is_playing: false, item: track('x', 'y', 'z', IMGS) } }).now, null);
  assert.equal(normalizeData({ playing: null }).now, null);
  assert.deepEqual(normalizeData({}).recent, []);
});

test('spotify: PKCE — a URL leva o desafio S256 do verifier e o callback troca o código por tokens', async () => {
  const { url, verifier } = spotify.auth.start({ redirectUri: 'http://127.0.0.1:3000/auth/spotify/callback', state: 'abc' });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://accounts.spotify.com/authorize');
  assert.equal(u.searchParams.get('client_id'), 'client123');
  assert.equal(u.searchParams.get('state'), 'abc');
  assert.equal(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:3000/auth/spotify/callback');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.ok(!url.includes('secret'));

  const realFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (u2, init) => {
    sent = { url: String(u2), body: new URLSearchParams(init.body), method: init.method };
    return new Response(JSON.stringify({ access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600, scope: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await spotify.auth.complete(new URLSearchParams({ code: 'CODE', state: 'abc' }), { redirectUri: 'http://127.0.0.1:3000/auth/spotify/callback', verifier });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(sent.method, 'POST');
  assert.equal(sent.url, 'https://accounts.spotify.com/api/token');
  assert.equal(sent.body.get('grant_type'), 'authorization_code');
  assert.equal(sent.body.get('code_verifier'), verifier);
  assert.equal(sent.body.has('client_secret'), false);
  assert.equal((await tokens.get('spotify')).refreshToken, 'RT1');
  assert.equal(await spotify.isConfigured(), true);
  assert.equal(statSync(process.env.ATMOSPHERE_TOKENS_FILE).mode & 0o777, 0o600); // só o dono lê
});

test('spotify: renova o token expirado e repete a chamada com o novo', async () => {
  await tokens.set('spotify', { accessToken: 'VELHO', refreshToken: 'RT1', expiresAt: Date.now() - 1000 });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u);
    calls.push({ url, auth: init.headers?.authorization, body: init.body ? new URLSearchParams(init.body) : null });
    const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/token')) return json({ access_token: 'NOVO', expires_in: 3600 }); // sem refresh_token novo
    if (url.includes('currently-playing')) return new Response(null, { status: 204 });
    if (url.includes('recently-played')) return json({ items: [] });
    if (url.includes('top/artists')) return json({ items: [] });
    return json({ items: [] });
  };
  try {
    const data = await spotify.fetch();
    assert.equal(data.now, null);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls[0].url, 'https://accounts.spotify.com/api/token');
  assert.equal(calls[0].body.get('grant_type'), 'refresh_token');
  assert.ok(calls.slice(1).every((c) => c.auth === 'Bearer NOVO'));
  const saved = await tokens.get('spotify');
  assert.equal(saved.accessToken, 'NOVO');
  assert.equal(saved.refreshToken, 'RT1'); // mantém o refresh token anterior
  assert.ok(!readFileSync(process.env.ATMOSPHERE_TOKENS_FILE, 'utf8').includes('client_secret'));
});

test('spotify: autorização negada no retorno vira erro público, sem gravar tokens', async () => {
  await tokens.delete('spotify');
  await assert.rejects(
    spotify.auth.complete(new URLSearchParams({ error: 'access_denied', state: 's' }), { redirectUri: 'x', verifier: 'v' }),
    (e) => e.code === 'auth',
  );
  assert.equal(await tokens.get('spotify'), null);
});

const GR = `<?xml version="1.0"?><rss version="2.0"><channel>
<item>
  <title><![CDATA[Solaris]]></title>
  <link><![CDATA[https://www.goodreads.com/review/show/123?utm_medium=api]]></link>
  <book_large_image_url><![CDATA[https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1/abc._SY75_.jpg]]></book_large_image_url>
  <author_name>Stanisław Lem</author_name>
  <user_rating>5</user_rating>
  <user_read_at><![CDATA[Fri, 11 Dec 2026 00:00:00 -0800]]></user_read_at>
  <user_date_added><![CDATA[Mon, 01 Dec 2026 10:00:00 -0800]]></user_date_added>
  <book_published>1961</book_published>
  <user_review><![CDATA[Oceano &amp; memória.<br/><br/>Perturbador.]]></user_review>
</item>
<item>
  <title>Sem capa</title>
  <link>https://www.goodreads.com/review/show/456</link>
  <book_large_image_url>https://s.gr-assets.com/assets/nophoto/book/111x148-bcc042a9c91a29c1d680899eff700a03.png</book_large_image_url>
  <author_name>Alguém</author_name>
  <user_rating>0</user_rating>
  <user_read_at></user_read_at>
  <user_date_added>Tue, 02 Dec 2026 09:00:00 -0800</user_date_added>
  <user_review></user_review>
</item></channel></rss>`;

test('goodreads: extrai capa (e versão grande), nota, autor, resenha e datas', () => {
  const [a, b] = parseShelf(GR, { dateField: 'user_read_at' });
  assert.equal(a.title, 'Solaris');
  assert.equal(a.subtitle, 'Stanisław Lem');
  assert.equal(a.rating, 5);
  assert.equal(a.url, 'https://www.goodreads.com/review/show/123'); // sem rastreadores
  assert.match(a.image, /abc\._SY75_\.jpg$/);
  assert.match(a.imageHD, /abc\._SY600_\.jpg$/);
  assert.equal(a.at, '2026-12-11T08:00:00.000Z');
  assert.equal(a.meta, 'Oceano & memória.\n\nPerturbador.');
  assert.equal(b.image, null); // "nophoto" não é capa
  assert.equal(b.rating, null); // 0 = sem nota
  assert.equal(b.at, '2026-12-02T17:00:00.000Z'); // cai para a data de inclusão
});

test('spotify: uma parte fora do ar (503) não derruba o resto; só falha se tocando+recentes falharem', async () => {
  await tokens.set('spotify', { accessToken: 'A', refreshToken: 'R', expiresAt: Date.now() + 3_600_000 });
  const realFetch = globalThis.fetch;
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const run = async (down) => {
    globalThis.fetch = async (u) => {
      const url = String(u);
      if (down.some((d) => url.includes(d))) return json({}, 503);
      if (url.includes('currently-playing')) return json({ is_playing: true, item: track('Ao vivo', 'Banda', 'Disco', IMGS) });
      return json({ items: [{ played_at: '2026-12-20T14:00:00Z', track: track('Antes', 'Banda', 'Disco', IMGS) }] });
    };
    return spotify.fetch();
  };
  const origError = console.error;
  console.error = () => {};
  try {
    const partial = await run(['recently-played']);
    assert.equal(partial.now.title, 'Ao vivo');
    assert.deepEqual(partial.recent, []);
    await assert.rejects(run(['recently-played', 'currently-playing']), (e) => e.code === 'upstream');
  } finally {
    globalThis.fetch = realFetch;
    console.error = origError;
  }
});
