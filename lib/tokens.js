import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Cofre local de credenciais obtidas por login (ex.: session key do Last.fm).
 * Fica só no servidor, em data/tokens.json com permissão 0600, e nunca é
 * enviado ao navegador.
 */
const FILE = process.env.ATMOSPHERE_TOKENS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'tokens.json');

function readAll() {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeAll(data) {
  mkdirSync(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, FILE);
  try { chmodSync(FILE, 0o600); } catch { /* Windows */ }
}

export const tokens = {
  get: (provider) => readAll()[provider] || null,
  set(provider, value) {
    const all = readAll();
    all[provider] = value;
    writeAll(all);
  },
  delete(provider) {
    const all = readAll();
    delete all[provider];
    writeAll(all);
  },
  exists: () => existsSync(FILE),
};
