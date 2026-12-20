const FAILURE_BACKOFF_MS = 15_000;

/**
 * Cache em memória com:
 *  - TTL por chave
 *  - deduplicação de requisições simultâneas
 *  - "stale-if-error": se o serviço falhar, devolve o último valor bom (marcado stale)
 *  - backoff curto após falhas, para não martelar a API
 */
export function createCache() {
  const store = new Map();
  const inflight = new Map();

  return async function remember(key, ttlMs, loader) {
    const now = Date.now();
    const entry = store.get(key);

    if (entry && !entry.error && now - entry.at < ttlMs) {
      return { value: entry.value, at: entry.at, stale: false, error: null };
    }
    if (entry?.error && now - entry.failedAt < FAILURE_BACKOFF_MS) {
      if (entry.value !== undefined) return { value: entry.value, at: entry.at, stale: true, error: entry.error };
      throw entry.error;
    }
    if (inflight.has(key)) return inflight.get(key);

    const task = (async () => {
      try {
        const value = await loader();
        const fresh = { value, at: Date.now(), error: null };
        store.set(key, fresh);
        return { ...fresh, stale: false };
      } catch (error) {
        store.set(key, { value: entry?.value, at: entry?.at, error, failedAt: Date.now() });
        if (entry?.value !== undefined) return { value: entry.value, at: entry.at, stale: true, error };
        throw error;
      } finally {
        inflight.delete(key);
      }
    })();

    inflight.set(key, task);
    return task;
  };
}
