// @ts-check
/**
 * Limpieza oportunista de salas vencidas (pendiente 3 de 1C–1F).
 *
 * Revisa unas pocas entradas de `roomCodes` con `expiresAt` ya pasado:
 * - si la sala se renovó (una ronda nueva alarga `meta/expiresAt`), solo
 *   actualiza el vencimiento del código;
 * - si de verdad venció, borra la sala, sus datos privados (cartones y
 *   semillas), el código y los punteros de reconexión que apuntan a ella.
 * Se ejecuta al crear una sala, con un tope por llamada, sin tareas programadas
 * (que exigirían Cloud Scheduler y el plan Blaze).
 */

/** @typedef {import("./lib/room.js").Deps} Deps */

/**
 * @param {Deps} deps
 * @param {number} [limit]
 * @returns {Promise<{deleted: string[], renewed: string[]}>}
 */
export async function cleanupExpiredRooms(deps, limit = 10) {
  const now = deps.now();
  const due = await deps.db.listByChildEndAt("roomCodes", "expiresAt", now, limit);
  /** @type {string[]} */ const deleted = [];
  /** @type {string[]} */ const renewed = [];
  for (const [code, entry] of Object.entries(due)) {
    const roomId = entry?.roomId;
    if (typeof roomId !== "string") {
      await deps.db.set(`roomCodes/${code}`, null);
      continue;
    }
    const meta = await deps.db.get(`rooms/${roomId}/meta`);
    if (meta && typeof meta.expiresAt === "number" && meta.expiresAt > now) {
      await deps.db.set(`roomCodes/${code}/expiresAt`, meta.expiresAt);
      renewed.push(code);
      continue;
    }
    const members = /** @type {Record<string, unknown>} */ ((await deps.db.get(`rooms/${roomId}/members`)) ?? {});
    /** @type {Record<string, null>} */
    const updates = { [`rooms/${roomId}`]: null, [`roomPrivate/${roomId}`]: null, [`roomCodes/${code}`]: null };
    for (const uid of Object.keys(members)) {
      const cur = await deps.db.get(`userRooms/${uid}/current`);
      if (cur?.roomId === roomId) updates[`userRooms/${uid}/current`] = null;
    }
    await deps.db.update(updates);
    deleted.push(code);
  }
  return { deleted, renewed };
}
