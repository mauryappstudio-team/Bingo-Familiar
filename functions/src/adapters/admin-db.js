// @ts-check
/**
 * Adaptador de Realtime Database sobre el Admin SDK (misma interfaz que memory-db).
 * Las transacciones se ejecutan con applyLocally = false (§9.2).
 */

/**
 * @param {import("firebase-admin/database").Database} database
 * @returns {import("./memory-db.js").Db}
 */
export function createAdminDb(database) {
  return {
    async get(path) {
      return (await database.ref(path).get()).val();
    },
    async set(path, value) {
      await database.ref(path).set(value);
    },
    async update(values) {
      await database.ref().update(values);
    },
    async transaction(path, fn) {
      const res = await database.ref(path).transaction(fn, undefined, false);
      return { committed: res.committed, value: res.snapshot.val() };
    },
    async listByChildEndAt(path, child, endAt, limit) {
      // Usa el índice `.indexOn: ["expiresAt"]` de roomCodes (database.rules.json).
      return (await database.ref(path).orderByChild(child).endAt(endAt).limitToFirst(limit).get()).val() ?? {};
    },
  };
}
