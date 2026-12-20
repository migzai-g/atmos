import { readFile, writeFile, mkdir, rename, chmod, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Cofre de credenciais obtidas por login (session key do Last.fm, tokens do Spotify).
 * Só existe no servidor; nunca é enviado ao navegador. Duas formas de guardar:
 *
 *  - Upstash Redis (REST) quando KV_REST_API_URL/KV_REST_API_TOKEN (ou
 *    UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN) estão definidos. É o que
 *    funciona em hospedagem serverless (Vercel), onde não dá para gravar arquivos.
 *  - Arquivo data/tokens.json (permissão 0600) caso contrário. Bom para rodar localmente.
 *
 * Toda a API é assíncrona.
 */

const FILE = process.env.ATMOSPHERE_TOKENS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'tokens.json');
const PREFIX = 'atmosphere:token:';

const redisUrl = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const redisToken = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
export const usingRedis = () => Boolean(redisUrl() && redisToken());

async function redis(command) {
  let res;
  try {
    res = await fetch(redisUrl(), {
      method: 'POST',
      headers: { authorization: `Bearer ${redisToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error('Não foi possível alcançar o Redis dos tokens.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error('O Redis dos tokens recusou a operação.');
  return json.result;
}

async function readAll() {
  try {
    return JSON.parse(await readFile(FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function writeAll(data) {
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await rename(tmp, FILE);
  try { await chmod(FILE, 0o600); } catch { /* Windows */ }
}

export const tokens = {
  async get(provider) {
    if (usingRedis()) {
      const raw = await redis(['GET', PREFIX + provider]);
      try { return raw ? JSON.parse(raw) : null; } catch { return null; }
    }
    return (await readAll())[provider] || null;
  },
  async set(provider, value) {
    if (usingRedis()) {
      await redis(['SET', PREFIX + provider, JSON.stringify(value)]);
      return;
    }
    const all = await readAll();
    all[provider] = value;
    await writeAll(all);
  },
  async delete(provider) {
    if (usingRedis()) {
      await redis(['DEL', PREFIX + provider]);
      return;
    }
    const all = await readAll();
    delete all[provider];
    await writeAll(all);
  },
};

export const _unlinkForTests = () => unlink(FILE).catch(() => {});
