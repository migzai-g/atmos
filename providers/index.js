import { publicError } from '../lib/http.js';
import lastfm from './lastfm.js';
import letterboxd from './letterboxd.js';
import spotify from './spotify.js';
import goodreads from './goodreads.js';

/**
 * REGISTRO DE PROVEDORES
 * ----------------------
 * Para adicionar um serviço (Goodreads, Spotify...), crie um arquivo nesta pasta
 * que exporte um objeto com este contrato e acrescente-o à lista abaixo:
 *
 *   {
 *     id:   'goodreads',            // identificador único
 *     name: 'Goodreads',            // nome exibido
 *     kind: 'audio' | 'screen' | 'reading',  // em qual cena da interface entra
 *     ttl:  600_000,                // quanto tempo (ms) manter em cache
 *     setup: 'Como configurar...',  // dica mostrada quando falta configuração
 *     isConfigured(): boolean | Promise<boolean>,
 *     fetch(): Promise<{
 *       now:        Item | null,    // o que está acontecendo agora
 *       recent:     Item[],         // atividade recente (mais nova primeiro)
 *       top:        Item[],         // ranking opcional (só texto)
 *       highlights: Item[],         // destaques visuais opcionais (com imagem)
 *       topLabel?:  string,
 *     }>
 *   }
 *
 *   Item = { title, subtitle?, meta?, image?, imageHD?, url?, at?, rating?, live? }
 *
 * Serviços com login (OAuth) também exportam `auth`, e o servidor cria sozinho
 * as rotas /auth/<id>/start, /callback e /disconnect:
 *
 *   auth: {
 *     configured(): boolean,
 *     start({ redirectUri, state }): { url, verifier? },   // devolve a URL de autorização
 *     complete(query: URLSearchParams, { redirectUri, verifier }): Promise<void>, // guarda tokens em lib/tokens.js
 *     disconnect(): void,
 *   }
 *
 * A interface compõe a tela a partir de `kind` e dos campos normalizados;
 * não é preciso alterar o front-end para um novo provedor desses tipos.
 */
export const providers = [lastfm, spotify, letterboxd, goodreads];

export const findProvider = (id) => providers.find((p) => p.id === id) || null;

export async function collect(remember) {
  return Promise.all(
    providers.map(async (p) => {
      const base = { id: p.id, name: p.name, kind: p.kind };
      if (!(await p.isConfigured())) return { ...base, status: 'not_configured', setup: p.setup };
      try {
        const r = await remember(`provider:${p.id}`, p.ttl, () => p.fetch());
        const d = r.value;
        const empty = !d.now && !d.recent?.length && !d.top?.length && !d.highlights?.length;
        return {
          ...base,
          status: empty ? 'empty' : 'ok',
          data: d,
          fetchedAt: new Date(r.at).toISOString(),
          stale: r.stale,
          error: r.stale ? publicError(r.error) : undefined,
        };
      } catch (err) {
        return { ...base, status: 'error', error: publicError(err) };
      }
    }),
  );
}
