// @ts-check
/**
 * Cloud Functions de Bingo Familiar (callables v2, us-central1).
 *
 * IMPORTANTE: en esta etapa solo se ejecutan en Firebase Emulator Suite con el
 * proyecto demo-bingo-familiar. Desplegarlas requiere el plan Blaze y una
 * autorización expresa (decisión A10); nada en este repositorio las despliega.
 */
import { initializeApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { createAdminDb } from "./src/adapters/admin-db.js";
import { HANDLERS } from "./src/handlers.js";
import { newSeed } from "./src/lib/cards.js";
import { AppError } from "./src/lib/errors.js";
import { defaultDeps } from "./src/lib/room.js";

setGlobalOptions({ region: "us-central1", maxInstances: 5, memory: "256MiB" });
initializeApp();

const db = createAdminDb(getDatabase());
/** @type {import("./src/lib/room.js").Deps} */
const deps = { ...defaultDeps(), db, newSeed };
// Ritmo de prueba (bolas cada 0,3 s, cierre manual de 1 s): SOLO en el emulador
// y solo si se pide con scripts/juego-local.mjs --rapido. En producción no existe
// FUNCTIONS_EMULATOR, así que esta rama nunca se activa allí.
if (process.env.FUNCTIONS_EMULATOR === "true" && process.env.BINGO_RITMO_PRUEBA === "1") {
  deps.engine = { minCallIntervalMs: 300, manualCloseGraceMs: 1000 };
}

/**
 * @param {string} name
 * @param {(deps: import("./src/lib/room.js").Deps, uid: string, data: unknown) => Promise<unknown>} handler
 */
function callable(name, handler) {
  return onCall({ enforceAppCheck: false, cors: true }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión para jugar.");
    const config = (await db.get("config")) ?? {};
    if (config.maintenance === true) throw new HttpsError("unavailable", "Mantenimiento en curso.", { reason: "maintenance" });
    try {
      return await handler(deps, request.auth.uid, request.data);
    } catch (err) {
      if (err instanceof AppError) {
        throw new HttpsError(/** @type {any} */ (err.code), err.reason, { reason: err.reason, retryAfterMs: err.retryAfterMs });
      }
      console.error(`${name}: error inesperado`, err instanceof Error ? err.message : err);
      throw new HttpsError("internal", "Error interno.");
    }
  });
}

export const createRoom = callable("createRoom", HANDLERS.createRoom);
export const joinRoom = callable("joinRoom", HANDLERS.joinRoom);
export const renameMember = callable("renameMember", HANDLERS.renameMember);
export const leaveRoom = callable("leaveRoom", HANDLERS.leaveRoom);
export const removeMember = callable("removeMember", HANDLERS.removeMember);
export const ensureHost = callable("ensureHost", HANDLERS.ensureHost);
export const updateSettings = callable("updateSettings", HANDLERS.updateSettings);
export const newRound = callable("newRound", HANDLERS.newRound);
export const resumeDealing = callable("resumeDealing", HANDLERS.resumeDealing);
export const callNumber = callable("callNumber", HANDLERS.callNumber);
export const claimPrize = callable("claimPrize", HANDLERS.claimPrize);
export const endRound = callable("endRound", HANDLERS.endRound);
export const finalizeRound = callable("finalizeRound", HANDLERS.finalizeRound);
