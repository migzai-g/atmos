import { env } from '../lib/env.js';
import { getText, ProviderError } from '../lib/http.js';
import { decode, tag, items as feedItems, htmlToText } from '../lib/xml.js';

/**
 * Letterboxd: a API oficial é restrita a apps aprovados pela equipe deles.
 * Aqui usamos o feed RSS oficial e público do perfil
 * (https://letterboxd.com/<usuario>/rss/), que traz diário, notas, pôsteres
 * e resenhas das entradas mais recentes.
 */

function reviewText(html) {
  if (!html) return '';
  return htmlToText(
    html
      .replace(/<p>\s*<img[^>]*>\s*<\/p>/gi, '')
      .replace(/<p>\s*Watched on[^<]*<\/p>/gi, ''),
  );
}

export function parseFeed(xml) {
  const films = [];
  for (const block of feedItems(xml)) {
    const title = tag(block, 'letterboxd:filmTitle');
    if (!title) continue; // listas e outras entradas que não são filmes
    const description = tag(block, 'description') || '';
    const poster = description.match(/<img[^>]+src="([^"]+)"/i)?.[1] || null;
    const rating = parseFloat(tag(block, 'letterboxd:memberRating') || '');
    const review = reviewText(description);
    const year = tag(block, 'letterboxd:filmYear');
    films.push({
      title,
      subtitle: year || '',
      meta: review.length > 360 ? `${review.slice(0, 357).trimEnd()}…` : review,
      image: poster ? decode(poster) : null,
      url: tag(block, 'link'),
      at: tag(block, 'letterboxd:watchedDate') || null, // YYYY-MM-DD
      rating: Number.isFinite(rating) ? rating : null,
      rewatch: tag(block, 'letterboxd:rewatch') === 'Yes',
      liked: tag(block, 'letterboxd:memberLike') === 'Yes',
      _pub: Date.parse(tag(block, 'pubDate') || '') || 0,
    });
  }
  films.sort((a, b) => (b.at || '').localeCompare(a.at || '') || b._pub - a._pub);
  return films.map(({ _pub, ...f }) => f);
}

export default {
  id: 'letterboxd',
  name: 'Letterboxd',
  kind: 'screen',
  ttl: 10 * 60_000,
  setup: 'Defina LETTERBOXD_USERNAME no .env (o perfil precisa ser público).',

  isConfigured: () => Boolean(env('LETTERBOXD_USERNAME')),

  async fetch() {
    const user = env('LETTERBOXD_USERNAME');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(user)) {
      throw new ProviderError('not_found', 'LETTERBOXD_USERNAME parece inválido.');
    }
    let xml;
    try {
      xml = await getText(`https://letterboxd.com/${user}/rss/`);
    } catch (err) {
      if (err.code === 'not_found') {
        throw new ProviderError('not_found', 'Perfil do Letterboxd não encontrado. Confira LETTERBOXD_USERNAME.');
      }
      throw err;
    }
    if (!xml.includes('<rss')) throw new ProviderError('parse', 'O Letterboxd não devolveu um feed RSS válido.');
    return { now: null, recent: parseFeed(xml).slice(0, 36), top: [], highlights: [] };
  },
};
