/** Tiny TTL cache + counters (Phase 16). In-memory, process-local. */

export function createTtlCache(ttlMs, maxSize = 500) {
  const store = new Map(); // key -> { value, expiresAt }

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      // Refresh insertion order for O(1) LRU eviction
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      if (store.has(key)) store.delete(key);
      else if (store.size >= maxSize) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) store.delete(oldestKey);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    has(key) {
      return this.get(key) !== undefined;
    },
    size() {
      return store.size;
    },
    clear() {
      store.clear();
    },
  };
}

/** Minimum-interval gate for respectful provider rate limits (Phase 4 #11). */
export function createRateGate(minIntervalMs) {
  let lastAt = 0;
  let chain = Promise.resolve();
  return function gated(run) {
    chain = chain.then(async () => {
      const wait = Math.max(0, lastAt + minIntervalMs - Date.now());
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastAt = Date.now();
    });
    return chain.then(run);
  };
}
