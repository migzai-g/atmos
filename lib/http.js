const UA = 'Atmosphere/1.0 (personal activity composition)';

/**
 * Erro "público" de um provedor. A mensagem pode ser exibida ao usuário,
 * então nunca deve conter URLs com chaves ou tokens.
 * code: not_configured | auth | not_found | rate_limit | timeout | network | upstream | parse
 */
export class ProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

function statusToError(status) {
  if (status === 404) return new ProviderError('not_found', 'Recurso não encontrado.');
  if (status === 401 || status === 403) return new ProviderError('auth', 'Acesso negado pelo serviço.');
  if (status === 429) return new ProviderError('rate_limit', 'Limite de requisições atingido. Tentando de novo em breve.');
  return new ProviderError('upstream', `O serviço respondeu com erro (${status}).`);
}

async function fetchChecked(url, { headers = {}, timeout = 10_000, read, method = 'GET', body }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      body,
      headers: { 'user-agent': UA, ...headers },
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (!res.ok) throw statusToError(res.status);
    return await read(res);
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    if (err?.name === 'AbortError') throw new ProviderError('timeout', 'O serviço demorou demais para responder.');
    throw new ProviderError('network', 'Não foi possível alcançar o serviço.');
  } finally {
    clearTimeout(timer);
  }
}

export const getText = (url, opts = {}) =>
  fetchChecked(url, { ...opts, headers: { accept: 'text/xml,application/xml,text/plain,*/*', ...opts.headers }, read: (r) => r.text() });

export const getJson = (url, opts = {}) =>
  fetchChecked(url, {
    ...opts,
    headers: { accept: 'application/json', ...opts.headers },
    read: async (r) => {
      try {
        return await r.json();
      } catch {
        throw new ProviderError('parse', 'Resposta inesperada do serviço.');
      }
    },
  });

/** POST application/x-www-form-urlencoded → JSON (troca de tokens OAuth). */
export const postForm = (url, form, opts = {}) =>
  fetchChecked(url, {
    ...opts,
    method: 'POST',
    body: new URLSearchParams(form).toString(),
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', ...opts.headers },
    read: async (r) => {
      try {
        return await r.json();
      } catch {
        throw new ProviderError('parse', 'Resposta inesperada do serviço.');
      }
    },
  });

/** GET JSON que trata 204 (sem conteúdo) como null. Usado pelo "tocando agora" do Spotify. */
export const getJsonOrEmpty = (url, opts = {}) =>
  fetchChecked(url, {
    ...opts,
    headers: { accept: 'application/json', ...opts.headers },
    read: async (r) => {
      if (r.status === 204) return null;
      try {
        return await r.json();
      } catch {
        throw new ProviderError('parse', 'Resposta inesperada do serviço.');
      }
    },
  });

export function publicError(err) {
  if (err instanceof ProviderError) return { code: err.code, message: err.message };
  console.error('[atmosphere] erro inesperado:', err);
  return { code: 'internal', message: 'Erro inesperado ao consultar o serviço.' };
}
