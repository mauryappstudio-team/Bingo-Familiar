// @ts-check
/**
 * Ciclo de rondas: configuración, nueva ronda de un toque (§7.4), reparto,
 * cantado, cierre manual y finalización con historial (X6). Entrega 1D.
 */
import {
  applyCall,
  applyDealt,
  applyEndRound,
  applyFinalize,
  applyNewRound,
  applyUpdateSettings,
  activeMembers,
} from "../shared/bingo-engine.js";
import { roundKeyOf } from "../shared/bingo-core.js";
import { deriveCard } from "./lib/cards.js";
import { AppError, fromFail } from "./lib/errors.js";
import { ROOM_TTL_MS, loadRoom, repairRound, runLive } from "./lib/room.js";
import * as v from "./lib/validate.js";

/** @typedef {import("./lib/room.js").Deps} Deps */
/** @typedef {import("../shared/bingo-engine.js").Live} Live */

/**
 * Respuesta pública mínima, siempre desde el estado confirmado.
 * @param {Live} live
 */
function view(live) {
  return {
    roundId: live.roundId,
    roundKey: live.roundKey,
    phase: live.phase,
    rev: live.rev,
    calledCount: live.round?.calledCount ?? 0,
    hostEpoch: live.host.epoch,
  };
}

/**
 * updateSettings({roomId, settings, hostEpoch})
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function updateSettings(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const hostEpoch = v.optionalEpoch(input.hostEpoch);
  await loadRoom(deps, roomId, uid);
  const { committed, live } = await runLive(deps, roomId, (l) => applyUpdateSettings(l, uid, hostEpoch, input.settings));
  if (!committed) {
    const r = applyUpdateSettings(live, uid, hostEpoch, input.settings);
    if (!r.ok) throw fromFail(r);
  }
  return { settings: live.nextSettings, ...view(live) };
}

/**
 * Pasos 4 y 5 de §7.4: cartones de todos los miembros activos (multirruta,
 * mismos valores en cada reintento) y paso a `playing`.
 * @param {Deps} deps
 * @param {string} roomId
 * @param {Live} live
 */
async function deal(deps, roomId, live) {
  const roundKey = live.roundKey;
  const seed = await deps.db.get(`roomPrivate/${roomId}/seeds/${roundKey}`);
  if (typeof seed !== "string") throw new AppError("failed-precondition", "seed-missing");
  /** @type {Record<string, any>} */
  const updates = {};
  for (const uid of activeMembers(live)) updates[`roomPrivate/${roomId}/cards/${roundKey}/${uid}`] = deriveCard(seed, uid);
  await deps.db.update(updates);
  const now = deps.now();
  return (await runLive(deps, roomId, (l) => applyDealt(l, roundKey, now))).live;
}

/**
 * newRound({roomId, expectedRoundId, hostEpoch}) — un solo toque (§7.4).
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function newRound(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const expectedRoundId = v.count(input.expectedRoundId);
  const hostEpoch = v.optionalEpoch(input.hostEpoch);
  await loadRoom(deps, roomId, uid);

  // Pasos 0-1: finalizar si corresponde y escribir el historial pendiente (X6).
  await repairRound(deps, roomId);

  // Paso 2: semilla de la próxima ronda (crear si no existe).
  const nextKey = roundKeyOf(expectedRoundId + 1);
  const seed = deps.newSeed();
  await deps.db.transaction(`roomPrivate/${roomId}/seeds/${nextKey}`, (cur) => (cur === null ? seed : cur));

  // Paso 3: avanzar la ronda (solo una llamada pasa la guarda).
  const now = deps.now();
  const { live } = await runLive(deps, roomId, (l) => applyNewRound(l, uid, hostEpoch, expectedRoundId, now));
  if (live.roundId !== expectedRoundId + 1) {
    const r = applyNewRound(live, uid, hostEpoch, expectedRoundId, now);
    throw r.ok ? new AppError("aborted", "retry") : fromFail(r);
  }
  await deps.db.set(`rooms/${roomId}/meta/expiresAt`, now + ROOM_TTL_MS);
  // Pasos 4-5.
  const after = live.phase === "dealing" && live.roundKey === nextKey ? await deal(deps, roomId, live) : live;
  return view(after);
}

/**
 * resumeDealing({roomId, roundKey}) — cualquier miembro, si el reparto quedó a medias.
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function resumeDealing(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const roundKey = v.roundKey(input.roundKey);
  const { live } = await loadRoom(deps, roomId, uid);
  if (live.roundKey !== roundKey) throw new AppError("failed-precondition", "stale-round");
  if (live.phase !== "dealing") return view(live);
  return view(await deal(deps, roomId, live));
}

/**
 * callNumber({roomId, expectedCount, hostEpoch}) → {ball, calledCount}
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function callNumber(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const expectedCount = v.count(input.expectedCount);
  const hostEpoch = v.optionalEpoch(input.hostEpoch);
  await loadRoom(deps, roomId, uid);
  const now = deps.now();
  const opts = { minCallIntervalMs: deps.engine?.minCallIntervalMs };
  const { committed, live } = await runLive(deps, roomId, (l) =>
    applyCall(l, uid, hostEpoch, expectedCount, now, deps.rng, opts),
  );
  const called = live.round?.called ?? [];
  if (committed && called.length === expectedCount + 1) {
    return { ball: called[expectedCount], ...view(live) };
  }
  const r = applyCall(live, uid, hostEpoch, expectedCount, now, () => 0, opts);
  throw r.ok ? new AppError("aborted", "stale-count") : fromFail(r);
}

/**
 * endRound({roomId, expectedRoundId, hostEpoch})
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function endRound(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const expectedRoundId = v.count(input.expectedRoundId);
  const hostEpoch = v.optionalEpoch(input.hostEpoch);
  await loadRoom(deps, roomId, uid);
  const now = deps.now();
  const opts = { manualCloseGraceMs: deps.engine?.manualCloseGraceMs };
  const { live } = await runLive(deps, roomId, (l) => applyEndRound(l, uid, hostEpoch, expectedRoundId, now, opts));
  if (live.phase !== "closing" && live.phase !== "finished") {
    const r = applyEndRound(live, uid, hostEpoch, expectedRoundId, now, opts);
    if (!r.ok) throw fromFail(r);
  }
  return { closesAt: live.round?.closing?.closesAt ?? null, ...view(live) };
}

/**
 * finalizeRound({roomId, roundKey}) — cualquier miembro tras `closesAt`; repara el historial.
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function finalizeRound(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const roundKey = v.roundKey(input.roundKey);
  const { live: before } = await loadRoom(deps, roomId, uid);
  if (before.roundKey !== roundKey) throw new AppError("failed-precondition", "stale-round");
  const live = await repairRound(deps, roomId);
  if (live.phase !== "finished") {
    const r = applyFinalize(live, roundKey, deps.now());
    if (!r.ok) throw fromFail(r);
  }
  return { historyState: live.round?.historyState ?? null, ...view(live) };
}
