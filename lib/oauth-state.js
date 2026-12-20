import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Estado do login OAuth guardado num cookie ASSINADO (HMAC-SHA256), em vez de na
 * memória do servidor: em hospedagem serverless a volta do login pode cair em outra
 * instância. O cookie amarra o retorno ao navegador que iniciou o login (anti-CSRF)
 * e carrega o verifier do PKCE. É HttpOnly, SameSite=Lax, vale 10 min e só no /auth.
 */

export const COOKIE = 'atm_oauth';
const TTL_MS = 10 * 60_000;

const mac = (body, secret) => createHmac('sha256', secret).update(body).digest('base64url');

export function newState() {
  return randomBytes(16).toString('hex');
}

export function seal({ id, state, verifier }, secret) {
  const body = Buffer.from(JSON.stringify({ id, state, verifier: verifier || null, exp: Date.now() + TTL_MS })).toString('base64url');
  return `${body}.${mac(body, secret)}`;
}

/** Devolve o conteúdo se a assinatura, o provedor, o state e a validade conferem; senão null. */
export function open(cookieValue, { id, state }, secret) {
  if (!cookieValue || !secret || !state) return null;
  const [body, sig] = String(cookieValue).split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(body, secret));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.id === id && p.state === state && p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

export function readCookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function setCookie(value, { secure, maxAge = TTL_MS / 1000 }) {
  return `${COOKIE}=${value}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
