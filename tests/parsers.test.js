import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed } from '../providers/letterboxd.js';
import { describeCode } from '../providers/weather.js';
import { isAllowedImage } from '../lib/images.js';
import { createCache } from '../lib/cache.js';

// Fixtures abaixo só existem para testar os parsers; o site nunca as usa.
const FEED = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:letterboxd="https://letterboxd.com" xmlns:tmdb="https://themoviedb.org">
<channel>
<item>
  <title>Perfect Days, 2023 - ★★★★½</title>
  <link>https://letterboxd.com/u/film/perfect-days/</link>
  <pubDate>Sat, 19 Dec 2026 10:00:00 +1300</pubDate>
  <letterboxd:watchedDate>2026-12-18</letterboxd:watchedDate>
  <letterboxd:rewatch>No</letterboxd:rewatch>
  <letterboxd:filmTitle>Perfect Days</letterboxd:filmTitle>
  <letterboxd:filmYear>2023</letterboxd:filmYear>
  <letterboxd:memberRating>4.5</letterboxd:memberRating>
  <letterboxd:memberLike>Yes</letterboxd:memberLike>
  <description><![CDATA[<p><img src="https://a.ltrbxd.com/resized/film-poster/1/2/3/x-0-600-0-900-crop.jpg?v=1"/></p> <p>Luz &amp; sombra.</p> <p>Segundo parágrafo.</p>]]></description>
</item>
<item>
  <title>Minha lista</title>
  <link>https://letterboxd.com/u/list/minha-lista/</link>
  <pubDate>Fri, 18 Dec 2026 10:00:00 +1300</pubDate>
  <description><![CDATA[<p>Uma lista, não um filme.</p>]]></description>
</item>
<item>
  <title>Stalker, 1979 - ★★★★★</title>
  <link>https://letterboxd.com/u/film/stalker/1/</link>
  <pubDate>Mon, 14 Dec 2026 10:00:00 +1300</pubDate>
  <letterboxd:watchedDate>2026-12-20</letterboxd:watchedDate>
  <letterboxd:rewatch>Yes</letterboxd:rewatch>
  <letterboxd:filmTitle>Stalker</letterboxd:filmTitle>
  <letterboxd:filmYear>1979</letterboxd:filmYear>
  <letterboxd:memberRating>5.0</letterboxd:memberRating>
  <description><![CDATA[<p><img src="https://a.ltrbxd.com/resized/film-poster/4/5/6/y-0-600-0-900-crop.jpg"/></p> <p>Watched on Sunday December 20, 2026.</p>]]></description>
</item>
</channel></rss>`;

test('letterboxd: ignora listas, ordena por data assistida e extrai campos', () => {
  const films = parseFeed(FEED);
  assert.equal(films.length, 2);
  assert.equal(films[0].title, 'Stalker'); // assistido em 20/12, antes publicado
  assert.equal(films[0].rewatch, true);
  assert.equal(films[0].rating, 5);
  assert.equal(films[0].meta, ''); // "Watched on..." não vira resenha
  const pd = films[1];
  assert.equal(pd.subtitle, '2023');
  assert.equal(pd.rating, 4.5);
  assert.equal(pd.liked, true);
  assert.equal(pd.at, '2026-12-18');
  assert.match(pd.image, /^https:\/\/a\.ltrbxd\.com\/.*crop\.jpg\?v=1$/);
  assert.equal(pd.meta, 'Luz & sombra.\n\nSegundo parágrafo.');
  assert.equal(pd.url, 'https://letterboxd.com/u/film/perfect-days/');
});

test('clima: códigos WMO viram categorias', () => {
  assert.equal(describeCode(0).category, 'clear');
  assert.equal(describeCode(63).category, 'rain');
  assert.equal(describeCode(95).category, 'storm');
  assert.equal(describeCode(73).category, 'snow');
});

test('proxy de imagens: só HTTPS e só hosts permitidos', () => {
  assert.ok(isAllowedImage('https://i.scdn.co/image/abc123'));
  assert.ok(isAllowedImage('https://a.ltrbxd.com/resized/film-poster/x.jpg'));
  assert.equal(isAllowedImage('http://a.ltrbxd.com/x.jpg'), null);
  assert.equal(isAllowedImage('https://evil.com/a.jpg'), null);
  assert.equal(isAllowedImage('https://ltrbxd.com.evil.com/a.jpg'), null);
  assert.equal(isAllowedImage('https://user:pw@a.ltrbxd.com/x.jpg'), null);
  assert.equal(isAllowedImage('https://a.ltrbxd.com:8443/x.jpg'), null);
  assert.equal(isAllowedImage('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(isAllowedImage('file:///etc/passwd'), null);
  assert.equal(isAllowedImage('not a url'), null);
});

test('cache: reaproveita, deduplica e devolve o último valor bom se o serviço falhar', async () => {
  const remember = createCache();
  let calls = 0;
  const loader = async () => ({ n: ++calls });
  const [a, b] = await Promise.all([remember('k', 1000, loader), remember('k', 1000, loader)]);
  assert.equal(calls, 1);
  assert.equal(a.value.n, b.value.n);

  const r2 = createCache();
  await r2('x', 0, async () => 'bom');
  const stale = await r2('x', 0, async () => { throw new Error('caiu'); });
  assert.equal(stale.value, 'bom');
  assert.equal(stale.stale, true);

  const r3 = createCache();
  await assert.rejects(() => r3('y', 0, async () => { throw new Error('caiu'); }), /caiu/);
});
