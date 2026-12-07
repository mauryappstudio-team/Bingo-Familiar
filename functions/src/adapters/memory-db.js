// @ts-check
/**
 * Base de datos en memoria con la misma interfaz que el adaptador de Admin SDK.
 * Solo para pruebas y la demo local: las transacciones son atómicas y cada
 * operación cede el turno (await) para que las llamadas concurrentes se intercalen.
 *
 * @typedef {{committed: boolean, value: any}} TxResult
 * @typedef {{
 *   get(path: string): Promise<any>,
 *   set(path: string, value: any): Promise<void>,
 *   update(values: Record<string, any>): Promise<void>,
 *   transaction(path: string, fn: (cur: any) => any): Promise<TxResult>,
 *   listByChildEndAt(path: string, child: string, endAt: number, limit: number): Promise<Record<string, any>>,
 * }} Db
 */

/** @param {string} path */
function parts(path) {
  return path.split("/").filter(Boolean);
}

/** @param {any} v @returns {any} */
function prune(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) {
    /** @type {any[]} */
    const arr = v.map(prune);
    return arr.every((/** @type {any} */ x) => x === null) ? null : arr;
  }
  if (typeof v === "object") {
    /** @type {Record<string, any>} */
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const p = prune(x);
      if (p !== null) out[k] = p;
    }
    return Object.keys(out).length ? out : null;
  }
  return v;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * @param {{firstPassNull?: boolean}} [opts] firstPassNull imita al Admin SDK, que
 *   suele llamar al callback primero con `null` (E3).
 * @returns {Db & {dump(): any}}
 */
export function createMemoryDb(opts = {}) {
  /** @type {any} */
  let root = null;

  /** @param {string} path */
  function read(path) {
    let node = root;
    for (const k of parts(path)) {
      if (node === null || typeof node !== "object") return null;
      node = node[k] ?? null;
    }
    return node === null ? null : structuredClone(node);
  }

  /** @param {string} path @param {any} value */
  function write(path, value) {
    const ks = parts(path);
    if (ks.length === 0) {
      root = prune(value);
      return;
    }
    root = root && typeof root === "object" ? root : {};
    let node = root;
    for (const k of ks.slice(0, -1)) {
      if (!node[k] || typeof node[k] !== "object") node[k] = {};
      node = node[k];
    }
    const last = /** @type {string} */ (ks.at(-1));
    const v = prune(structuredClone(value));
    if (v === null) delete node[last];
    else node[last] = v;
    root = prune(root);
  }

  return {
    async get(path) {
      await tick();
      return read(path);
    },
    async set(path, value) {
      await tick();
      write(path, value);
    },
    async update(values) {
      await tick();
      for (const [p, v] of Object.entries(values)) write(p, v);
    },
    async transaction(path, fn) {
      await tick();
      if (opts.firstPassNull && read(path) !== null) {
        const guess = fn(null);
        if (guess === undefined) return { committed: false, value: read(path) };
      }
      const next = fn(read(path));
      if (next === undefined) return { committed: false, value: read(path) };
      write(path, next);
      return { committed: true, value: read(path) };
    },
    async listByChildEndAt(path, child, endAt, limit) {
      await tick();
      const all = /** @type {Record<string, any>} */ (read(path) ?? {});
      const keys = Object.keys(all)
        .filter((k) => typeof all[k]?.[child] === "number" && all[k][child] <= endAt)
        .sort((a, b) => all[a][child] - all[b][child] || (a < b ? -1 : 1))
        .slice(0, limit);
      return Object.fromEntries(keys.map((k) => [k, all[k]]));
    },
    dump() {
      return structuredClone(root);
    },
  };
}
