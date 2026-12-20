import { env } from '../lib/env.js';
import { getText, ProviderError } from '../lib/http.js';
import { tag, items as feedItems, htmlToText } from '../lib/xml.js';

/**
 * Goodreads encerrou sua API pública em 2020. O que continua disponível é o
 * feed RSS das prateleiras do perfil público:
 *   https://www.goodreads.com/review/list_rss/<id>?shelf=<prateleira>
 * É um recurso não oficial e o Goodreads pode alterá-lo ou removê-lo; por isso
 * este provedor trata qualquer resposta inesperada como erro "parse" e a
 * interface continua funcionando sem ele.
 *
 * Config: GOODREADS_USER_ID (o número na URL do seu perfil) e, se o seu perfil
 * não for totalmente público, GOODREADS_RSS_KEY (o "key=" do link RSS do seu perfil).
 */

const NO_PHOTO = /nophoto|no-cover/i;

function cover(raw) {
  const url = raw && !NO_PHOTO.test(raw) ? raw.trim() : null;
  if (!url) return { image: null, imageHD: null };
  // Capas vêm em miniaturas (._SY75_.jpg); tenta a versão grande e o front volta para a original.
  const imageHD = /\._S[XY]\d+_\./.test(url) ? url.replace(/\._S[XY]\d+_\./, '._SY600_.') : null;
  return { image: url, imageHD };
}

function parseDate(raw) {
  const t = Date.parse(raw || '');
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function parseShelf(xml, { dateField }) {
  const out = [];
  for (const block of feedItems(xml)) {
    const title = tag(block, 'title');
    if (!title) continue;
    const rating = parseInt(tag(block, 'user_rating') || '', 10);
    const review = htmlToText(tag(block, 'user_review') || '');
    const pub = tag(block, 'book_published');
    out.push({
      title,
      subtitle: tag(block, 'author_name') || '',
      meta: review.length > 360 ? `${review.slice(0, 357).trimEnd()}…` : review,
      ...cover(tag(block, 'book_large_image_url') || tag(block, 'book_image_url')),
      url: tag(block, 'link')?.split('?')[0] || null,
      at: parseDate(tag(block, dateField)) || parseDate(tag(block, 'user_date_added')),
      rating: rating > 0 ? rating : null, // 0 = sem nota
      year: pub || null,
    });
  }
  return out;
}

async function shelf(name) {
  const id = env('GOODREADS_USER_ID');
  const params = new URLSearchParams({ shelf: name, sort: 'date_read', order: 'd', per_page: '40' });
  if (env('GOODREADS_RSS_KEY')) params.set('key', env('GOODREADS_RSS_KEY'));
  let xml;
  try {
    xml = await getText(`https://www.goodreads.com/review/list_rss/${id}?${params}`);
  } catch (err) {
    if (err.code === 'not_found') {
      throw new ProviderError('not_found', 'Perfil do Goodreads não encontrado. Confira GOODREADS_USER_ID.');
    }
    if (err.code === 'auth') {
      throw new ProviderError('auth', 'O Goodreads recusou o acesso ao feed. Torne o perfil público ou defina GOODREADS_RSS_KEY.');
    }
    throw err;
  }
  if (!xml.includes('<rss')) throw new ProviderError('parse', 'O Goodreads não devolveu um feed RSS válido.');
  return xml;
}

export default {
  id: 'goodreads',
  name: 'Goodreads',
  kind: 'reading',
  ttl: 15 * 60_000,
  setup: 'Defina GOODREADS_USER_ID no .env (o número na URL do seu perfil; o perfil precisa ser público).',

  isConfigured: () => /^\d{1,12}$/.test(env('GOODREADS_USER_ID')),

  async fetch() {
    const [current, read] = await Promise.all([shelf('currently-reading'), shelf('read')]);
    const reading = parseShelf(current, { dateField: 'user_date_added' });
    const finished = parseShelf(read, { dateField: 'user_read_at' });
    return {
      now: reading[0] || null,
      recent: [...reading.slice(1), ...finished].slice(0, 36),
      top: [],
      highlights: [],
    };
  },
};
