// @ts-check
/**
 * Utilidades comunes de las funciones: dependencias inyectables, transacción
 * sobre `live` con el patrón de §9.2, mantenimiento oportunista (X6) y presencia.
 */
import { randomBytes, randomInt } from "node:crypto";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../../shared/bingo-core.js";
import { applyFinalize, applyHistoryWritten, historyRecord, normalizeLive } from "../../shared/bingo-engine.js";
import { AppError } from "./errors.js";

/**
 * @typedef {import("../../shared/bingo-engine.js").Live} Live
 * @typedef {import("../../shared/bingo-engine.js").Result} Result
 * @typedef {{
 *   db: import("../adapters/memory-db.js").Db,
 *   now: () => number,
 *   rng: () => number,
 *   newId: () => string,
 *   newCode: () => string,
 *   newSeed: () => string,
 *   engine?: {maxPlayers?: number, minCallIntervalMs?: number, manualCloseGraceMs?: number},
 *   limits?: {createPerHour?: number, joinPer10Min?: number},
 * }} Deps
 */

/** Duración de una sala sin actividad (renovada en cada ronda nueva). */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
/** Una ranura de presencia vence a los 75 s (O1). */
export const SLOT_TTL_MS = 75 * 1000;
/** El anfitrión se considera ausente tras 90 s sin presencia vigente (O1). */
export const HOST_ABSENT_MS = 90 * 1000;

/** Dependencias de producción (y emulador). */
export function defaultDeps() {
  return {
    now: () => Date.now(),
    rng: () => randomInt(0, 2 ** 32) / 2 ** 32,
    newId: () => randomBytes(15).toString("base64url"),
    newCode: () => Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join(""),
  };
}

/** @param {string} roomId */
export const livePath = (roomId) => `rooms/${roomId}/live`;

/**
 * Ejecuta una transición pura sobre `live`. El callback es puro: no lee ni
 * escribe variables externas. Devuelve el valor CONFIRMADO, normalizado.
 * @param {Deps} deps
 * @param {string} roomId
 * @param {(live: Live) => Result} transition
 * @returns {Promise<{committed: boolean, live: Live}>}
 */
export async function runLive(deps, roomId, transition) {
  const res = await deps.db.transaction(livePath(roomId), (cur) => {
    if (cur === null) return null; // 1.ª pasada sin caché: el servidor reintenta con el valor real (E3)
    const live = normalizeLive(cur);
    if (!live) return undefined;
    const r = transition(live);
    if (r.ok) return r.live;
    return r.live ?? undefined; // fallo que igual cierra ventanas vencidas: se confirma
  });
  const live = normalizeLive(res.value);
  if (!live) throw new AppError("not-found", "room-not-found");
  return { committed: res.committed, live };
}

/**
 * Lee la sala y verifica que esté activa y que quien llama sea miembro activo.
 * @param {Deps} deps
 * @param {string} roomId
 * @param {string} uid
 * @param {{allowNonMember?: boolean}} [opts]
 */
export async function loadRoom(deps, roomId, uid, opts = {}) {
  const [meta, rawLive] = await Promise.all([deps.db.get(`rooms/${roomId}/meta`), deps.db.get(livePath(roomId))]);
  const live = normalizeLive(rawLive);
  if (!meta || meta.state !== "active" || !live) throw new AppError("not-found", "room-not-found");
  if (meta.expiresAt && meta.expiresAt < deps.now()) throw new AppError("not-found", "room-expired");
  if (!opts.allowNonMember && live.roster[uid] !== "active") throw new AppError("permission-denied", "not-member");
  return { meta, live };
}

/**
 * Mantenimiento oportunista (X6): finaliza una ronda `closing` vencida y escribe
 * el historial pendiente. Idempotente; lo llaman joinRoom, newRound, finalizeRound…
 * @param {Deps} deps
 * @param {string} roomId
 * @returns {Promise<Live>}
 */
export async function repairRound(deps, roomId) {
  let live = normalizeLive(await deps.db.get(livePath(roomId)));
  if (!live || !live.round) return /** @type {Live} */ (live);
  const now = deps.now();
  if (live.phase === "closing" && live.round.closing && now >= live.round.closing.closesAt) {
    const roundKey = live.roundKey;
    live = (await runLive(deps, roomId, (l) => applyFinalize(l, roundKey, now))).live;
  }
  if (live.phase === "finished" && live.round?.historyState === "pending") {
    const roundKey = live.roundKey;
    await deps.db.set(`rooms/${roomId}/history/${roundKey}`, historyRecord(live));
    live = (await runLive(deps, roomId, (l) => applyHistoryWritten(l, roundKey))).live;
  }
  return live;
}

/**
 * Presencia vista con el reloj del servidor (O1): en línea = alguna ranura con
 * `at` de hace menos de 75 s. El anfitrión está ausente si además su `lastSeen`
 * tiene más de 90 s.
 * @param {Deps} deps
 * @param {string} roomId
 * @param {Live} live
 */
export async function readPresence(deps, roomId, live) {
  const presence = (await deps.db.get(`rooms/${roomId}/presence`)) ?? {};
  const now = deps.now();
  /** @type {Set<string>} */
  const onlineUids = new Set();
  for (const [uid, p] of Object.entries(/** @type {Record<string, any>} */ (presence))) {
    const slots = Object.values(p?.slots ?? {});
    if (slots.some((s) => typeof s?.at === "number" && now - s.at < SLOT_TTL_MS)) onlineUids.add(uid);
  }
  const hp = /** @type {Record<string, any>} */ (presence)[live.host.uid];
  const recentlySeen = typeof hp?.lastSeen === "number" && now - hp.lastSeen < HOST_ABSENT_MS;
  return { onlineUids, hostOnline: onlineUids.has(live.host.uid) || recentlySeen };
}

/**
 * Límite de uso de ventana fija, en una transacción (§11.4).
 * @param {Deps} deps
 * @param {string} bucket
 * @param {number} max
 * @param {number} windowMs
 */
export async function rateLimit(deps, bucket, max, windowMs) {
  const now = deps.now();
  const res = await deps.db.transaction(`rateLimits/${bucket}`, (cur) => {
    const c = cur && typeof cur.start === "number" && now - cur.start < windowMs ? cur : { start: now, count: 0 };
    if (c.count >= max) return undefined;
    return { start: c.start, count: c.count + 1 };
  });
  if (!res.committed) {
    const start = res.value?.start ?? now;
    throw new AppError("resource-exhausted", "rate-limited", { retryAfterMs: Math.max(0, start + windowMs - now) });
  }
}
