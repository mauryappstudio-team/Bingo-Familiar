// @ts-check
/**
 * Salas: crear (con idempotencia X5 y concesión O4), unirse, renombrar, salir,
 * liberar fantasmas y traspaso de anfitrión. Entrega 1C.
 */
import { MAX_PLAYERS, SCHEMA_VERSION } from "../shared/bingo-core.js";
import { applyEnsureHost, applyJoin, applyLeave, applyRemove, createLive } from "../shared/bingo-engine.js";
import { cleanupExpiredRooms } from "./cleanup.js";
import { deriveCard } from "./lib/cards.js";
import { AppError, fromFail } from "./lib/errors.js";
import { ROOM_TTL_MS, livePath, loadRoom, rateLimit, readPresence, repairRound, runLive } from "./lib/room.js";
import * as v from "./lib/validate.js";

/** @typedef {import("./lib/room.js").Deps} Deps */

const LEASE_MS = 30 * 1000;
const CODE_ATTEMPTS = 8;

/**
 * Escribe el cartón de un miembro para la ronda actual, si hay una en curso.
 * Idempotente: la semilla fija el cartón (§9.3).
 * @param {Deps} deps
 * @param {string} roomId
 * @param {import("../shared/bingo-engine.js").Live} live
 * @param {string} uid
 */
async function ensureCard(deps, roomId, live, uid) {
  if (!["dealing", "playing", "closing"].includes(live.phase)) return;
  const seed = await deps.db.get(`roomPrivate/${roomId}/seeds/${live.roundKey}`);
  if (typeof seed !== "string") return;
  const path = `roomPrivate/${roomId}/cards/${live.roundKey}/${uid}`;
  if ((await deps.db.get(path)) === null) await deps.db.set(path, deriveCard(seed, uid));
}

/**
 * createRoom({requestId, name}) → {roomId, code}
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function createRoom(deps, uid, data) {
  const input = v.obj(data);
  const requestId = v.requestId(input.requestId);
  const name = v.name(input.name);
  const idemPath = `idempotency/${uid}/createRoom/${requestId}`;
  const owner = deps.newId();
  const now = deps.now();

  // 1. Tomar la concesión (O4). Solo una ejecución avanza a la vez.
  const lease = await deps.db.transaction(idemPath, (cur) => {
    if (cur && cur.state === "done") return undefined;
    if (cur && cur.lease && cur.lease.until > now && cur.lease.owner !== owner) return undefined;
    return { ...(cur ?? { state: "started", startedAt: now }), lease: { owner, until: now + LEASE_MS } };
  });
  if (!lease.committed) {
    if (lease.value?.state === "done") return { roomId: lease.value.roomId, code: lease.value.code };
    throw new AppError("aborted", "in-progress", { retryAfterMs: Math.max(0, lease.value.lease.until - now) });
  }
  const firstAttempt = !lease.value.roomId && !lease.value.counted;
  if (firstAttempt) {
    await rateLimit(deps, `${uid}/createRoom`, deps.limits?.createPerHour ?? 10, 60 * 60 * 1000);
  }

  /** Paso protegido por la concesión: escribe solo si sigue siendo el dueño. */
  const step = async (/** @type {(cur: any) => any} */ patch) => {
    const r = await deps.db.transaction(idemPath, (cur) => {
      if (cur === null) return null; // 1.ª pasada sin caché (E3)
      if (cur.lease?.owner !== owner) return undefined;
      return { ...cur, ...patch(cur), lease: { owner, until: deps.now() + LEASE_MS } };
    });
    if (!r.committed || r.value?.lease?.owner !== owner) throw new AppError("aborted", "lease-lost");
    return r.value;
  };

  // 2. roomId fijo para esta solicitud.
  const rec = await step((cur) => ({ roomId: cur.roomId ?? deps.newId(), counted: true }));
  const roomId = /** @type {string} */ (rec.roomId);

  // 3. Sala `pending` (idempotente: no pisa una sala ya creada).
  const expiresAt = now + ROOM_TTL_MS;
  const meta = await deps.db.get(`rooms/${roomId}/meta`);
  if (!meta) {
    await deps.db.update({
      [`rooms/${roomId}/meta`]: {
        hostUid: uid,
        state: "pending",
        createdAt: now,
        expiresAt,
        schemaVersion: SCHEMA_VERSION,
        visibility: "private",
        mode: "classic",
        locale: "es-CL",
        maxPlayers: MAX_PLAYERS,
      },
      [`rooms/${roomId}/members/${uid}`]: { name, joinedAt: now, role: "host" },
    });
  }
  await deps.db.transaction(livePath(roomId), (cur) => (cur === null ? createLive(uid) : cur));

  // 4. Reservar un código de 5 caracteres sin colisiones (C5).
  let code = /** @type {string | undefined} */ (rec.code);
  for (let i = 0; !code && i < CODE_ATTEMPTS; i++) {
    const candidate = deps.newCode();
    const r = await deps.db.transaction(`roomCodes/${candidate}`, (cur) => {
      if (cur === null) return { roomId, state: "active", expiresAt };
      return cur.roomId === roomId ? cur : undefined;
    });
    if (r.committed) code = candidate;
  }
  if (!code) throw new AppError("unavailable", "no-free-code");
  await step(() => ({ code }));

  // 5. Activar la sala y guardar el puntero de reconexión.
  await deps.db.update({
    [`rooms/${roomId}/meta/state`]: "active",
    [`rooms/${roomId}/meta/code`]: code,
    [`userRooms/${uid}/current`]: { roomId, code, joinedAt: now },
  });
  await step(() => ({ state: "done", doneAt: deps.now() }));
  try {
    await cleanupExpiredRooms(deps, 10); // limpieza oportunista (best-effort)
  } catch (err) {
    console.error("cleanupExpiredRooms:", err instanceof Error ? err.message : err);
  }
  return { roomId, code };
}

/**
 * joinRoom({code, name}) → {roomId, code, roundKey, phase, rejoined}
 * Idempotente: también sirve para reconectar tras recargar.
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function joinRoom(deps, uid, data) {
  const input = v.obj(data);
  const code = v.roomCode(input.code);
  const name = input.name === undefined ? null : v.name(input.name);
  await rateLimit(deps, `${uid}/joinRoom`, deps.limits?.joinPer10Min ?? 30, 10 * 60 * 1000);

  const entry = await deps.db.get(`roomCodes/${code}`);
  if (!entry || entry.state !== "active") throw new AppError("not-found", "room-not-found");
  const roomId = /** @type {string} */ (entry.roomId);
  await loadRoom(deps, roomId, uid, { allowNonMember: true });
  await repairRound(deps, roomId);

  const existing = await deps.db.get(`rooms/${roomId}/members/${uid}`);
  if (!existing && !name) throw new AppError("invalid-argument", "invalid-name");
  const maxPlayers = deps.engine?.maxPlayers ?? MAX_PLAYERS;
  const { live } = await runLive(deps, roomId, (l) => {
    const r = applyJoin(l, uid, { maxPlayers });
    return r;
  });
  if (live.roster[uid] !== "active") {
    const r = applyJoin(live, uid, { maxPlayers });
    throw r.ok ? new AppError("aborted", "retry") : fromFail(r);
  }
  const now = deps.now();
  /** @type {Record<string, any>} */
  const updates = { [`userRooms/${uid}/current`]: { roomId, code, joinedAt: existing?.joinedAt ?? now } };
  if (!existing) updates[`rooms/${roomId}/members/${uid}`] = { name, joinedAt: now, role: "player" };
  else if (name && name !== existing.name) updates[`rooms/${roomId}/members/${uid}/name`] = name;
  await deps.db.update(updates);
  await ensureCard(deps, roomId, live, uid);
  return { roomId, code, roundKey: live.roundKey, phase: live.phase, rejoined: Boolean(existing) };
}

/**
 * renameMember({roomId, name})
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function renameMember(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const name = v.name(input.name);
  await loadRoom(deps, roomId, uid);
  await deps.db.set(`rooms/${roomId}/members/${uid}/name`, name);
  return { name };
}

/**
 * leaveRoom({roomId})
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function leaveRoom(deps, uid, data) {
  const roomId = v.roomId(v.obj(data).roomId);
  const { live: before } = await loadRoom(deps, roomId, uid, { allowNonMember: true });
  const { onlineUids } = await readPresence(deps, roomId, before);
  const { live } = await runLive(deps, roomId, (l) => applyLeave(l, uid, { onlineUids }));
  const current = await deps.db.get(`userRooms/${uid}/current`);
  /** @type {Record<string, any>} */
  const updates = { [`rooms/${roomId}/presence/${uid}`]: null };
  if (current?.roomId === roomId) updates[`userRooms/${uid}/current`] = null;
  if (live.host.uid !== before.host.uid) {
    updates[`rooms/${roomId}/meta/hostUid`] = live.host.uid; // espejo informativo (X3)
    updates[`rooms/${roomId}/members/${live.host.uid}/role`] = "host";
    updates[`rooms/${roomId}/members/${before.host.uid}/role`] = "player";
  }
  await deps.db.update(updates);
  return { left: true };
}

/**
 * removeMember({roomId, uid, hostEpoch}) — solo el anfitrión vigente (X3, O2).
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function removeMember(deps, uid, data) {
  const input = v.obj(data);
  const roomId = v.roomId(input.roomId);
  const target = v.uid(input.uid);
  const hostEpoch = v.optionalEpoch(input.hostEpoch);
  await loadRoom(deps, roomId, uid);
  const { live } = await runLive(deps, roomId, (l) => applyRemove(l, uid, hostEpoch, target));
  if (live.roster[target] !== "removed") {
    const r = applyRemove(live, uid, hostEpoch, target);
    if (!r.ok) throw fromFail(r);
  }
  await deps.db.update({ [`rooms/${roomId}/presence/${target}`]: null });
  return { removed: target };
}

/**
 * ensureHost({roomId}) → {hostUid, epoch, transferred}
 * @param {Deps} deps
 * @param {string} uid
 * @param {unknown} data
 */
export async function ensureHost(deps, uid, data) {
  const roomId = v.roomId(v.obj(data).roomId);
  const { live: before } = await loadRoom(deps, roomId, uid);
  await repairRound(deps, roomId);
  const presence = await readPresence(deps, roomId, before);
  const { live } = await runLive(deps, roomId, (l) => {
    // La transacción recalcula con el anfitrión vigente: si cambió, su presencia no se leyó.
    const p = l.host.uid === before.host.uid ? presence : { ...presence, hostOnline: true };
    return applyEnsureHost(l, uid, p);
  });
  const transferred = live.host.uid !== before.host.uid;
  if (transferred) {
    await deps.db.update({
      [`rooms/${roomId}/meta/hostUid`]: live.host.uid,
      [`rooms/${roomId}/members/${live.host.uid}/role`]: "host",
      [`rooms/${roomId}/members/${before.host.uid}/role`]: "player",
    });
  }
  return { hostUid: live.host.uid, epoch: live.host.epoch, transferred };
}

export { ensureCard };
