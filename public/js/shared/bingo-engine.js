// @ts-check
/**
 * Motor de Bingo Familiar (fuente canónica, entregas 1C–1D).
 *
 * Transiciones PURAS del nodo `rooms/{roomId}/live`: `(live, entrada, now) → resultado`.
 * El servidor las ejecuta dentro de la transacción de RTDB (§9.2): sin E/S, sin
 * Date.now(), sin Math.random() (el RNG se inyecta) y sin mutar la entrada.
 * Se copia a `public/js/shared/` y `functions/shared/` con `npm run sync-shared`.
 *
 * Referencias: especificación v3 §7–§9, anexo v3.1 (X3, X4, X6) y observación O2
 * (`live.roster` como autoridad de membresía, `live.host` como autoridad del anfitrión).
 *
 * Juego exclusivamente recreativo: los porotos no tienen valor monetario, solo
 * crecen y nunca se transfieren.
 */
import {
  MAX_PLAYERS,
  PRIZE_TYPES,
  SCHEMA_VERSION,
  TIMINGS,
  TOTAL_BALLS,
  completionIndex,
  defaultSettings,
  prizeCells,
  prizePoints,
  roundKeyOf,
  validateSettings,
} from "./bingo-core.js";

/**
 * @typedef {import("./bingo-core.js").Card} Card
 * @typedef {import("./bingo-core.js").RoundSettings} RoundSettings
 * @typedef {"fig1" | "fig2" | "full"} PrizeType
 * @typedef {"lobby" | "dealing" | "playing" | "closing" | "finished"} Phase
 * @typedef {{points: number, completionIndex: number, completionBall: number, claimedAt: number}} Winner
 * @typedef {{status: "open" | "window" | "closed", windowIndex?: number, windowBall?: number,
 *            windowClosesAt?: number, winners: Record<string, Winner>}} Prize
 * @typedef {{reason: "allPrizes" | "allBalls" | "manual", closesAt: number}} Closing
 * @typedef {{settings: RoundSettings, called: number[], calledCount: number, lastCallAt: number,
 *            dealingStartedAt: number, startedAt: number | null, prizes: Record<PrizeType, Prize>,
 *            closing: Closing | null, finishedAt: number | null, historyState: "pending" | "written" | null}} Round
 * @typedef {{schemaVersion: number, rev: number, roundId: number, roundKey: string, phase: Phase,
 *            host: {uid: string, epoch: number}, roster: Record<string, "active" | "left" | "removed">,
 *            joinOrder: Record<string, number>, seq: number, nextSettings: RoundSettings,
 *            round: Round | null, scores: Record<string, number>}} Live
 * @typedef {"failed-precondition" | "permission-denied" | "resource-exhausted" | "invalid-argument" | "aborted" | "not-found"} ErrorCode
 * @typedef {{ok: true, live: Live, info?: string}} Ok
 * @typedef {{ok: false, code: ErrorCode, reason: string, retryAfterMs?: number, live?: Live}} Fail
 * @typedef {Ok | Fail} Result
 */

/** Tiempos en milisegundos que usa el motor (el modo de prueba puede acortarlos). */
export const DEFAULT_ENGINE_OPTIONS = Object.freeze({
  maxPlayers: MAX_PLAYERS,
  minCallIntervalMs: TIMINGS.minCallIntervalSec * 1000,
  manualCloseGraceMs: TIMINGS.manualCloseGraceSec * 1000,
});

/**
 * @param {ErrorCode} code
 * @param {string} reason
 * @param {{retryAfterMs?: number, live?: Live}} [extra]
 * @returns {Fail}
 */
function fail(code, reason, extra = {}) {
  return { ok: false, code, reason, ...extra };
}

/** @template T @param {T} v @returns {T} */
function clone(v) {
  return structuredClone(v);
}

/** @param {Live} live */
function bump(live) {
  live.rev = (live.rev ?? 0) + 1;
  return live;
}

/** @returns {Prize} */
function openPrize() {
  return { status: "open", winners: {} };
}

/**
 * Estado inicial de `live` al crear una sala.
 * @param {string} hostUid
 * @returns {Live}
 */
export function createLive(hostUid) {
  return {
    schemaVersion: SCHEMA_VERSION,
    rev: 1,
    roundId: 0,
    roundKey: roundKeyOf(0),
    phase: "lobby",
    host: { uid: hostUid, epoch: 1 },
    roster: { [hostUid]: "active" },
    joinOrder: { [hostUid]: 1 },
    seq: 1,
    nextSettings: defaultSettings(),
    round: null,
    scores: { [hostUid]: 0 },
  };
}

/**
 * Rellena los nodos que RTDB omite (objetos y arreglos vacíos, valores null).
 * Devuelve `null` si el valor no es un `live` reconocible.
 * @param {unknown} raw
 * @returns {Live | null}
 */
export function normalizeLive(raw) {
  if (!raw || typeof raw !== "object") return null;
  const src = /** @type {Record<string, any>} */ (raw);
  if (!src.host || typeof src.host.uid !== "string") return null;
  const live = /** @type {Live} */ (clone(src));
  live.schemaVersion ??= SCHEMA_VERSION;
  live.rev ??= 0;
  live.roundId ??= 0;
  live.roundKey ??= roundKeyOf(live.roundId);
  live.phase ??= "lobby";
  live.host.epoch ??= 1;
  live.roster ??= {};
  live.joinOrder ??= {};
  live.seq ??= 0;
  live.nextSettings ??= defaultSettings();
  live.scores ??= {};
  live.round ??= null;
  if (live.round) {
    const r = live.round;
    r.called = Array.isArray(r.called) ? r.called.filter((n) => Number.isInteger(n)) : Object.values(r.called ?? {});
    r.calledCount ??= r.called.length;
    r.lastCallAt ??= 0;
    r.startedAt ??= null;
    r.closing ??= null;
    r.finishedAt ??= null;
    r.historyState ??= null;
    r.prizes ??= /** @type {any} */ ({});
    for (const t of PRIZE_TYPES) {
      r.prizes[t] ??= openPrize();
      r.prizes[t].winners ??= {};
    }
  }
  return live;
}

/** @param {Live} live */
export function activeMembers(live) {
  return Object.keys(live.roster)
    .filter((uid) => live.roster[uid] === "active")
    .sort((a, b) => (live.joinOrder[a] ?? Infinity) - (live.joinOrder[b] ?? Infinity) || (a < b ? -1 : 1));
}

/**
 * Verifica, DENTRO de la transacción, que quien llama sea el anfitrión vigente (X3).
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @returns {Fail | null}
 */
function hostGuard(live, uid, hostEpoch) {
  if (live.host.uid !== uid) return fail("permission-denied", hostEpoch !== undefined ? "host-changed" : "not-host");
  if (hostEpoch !== undefined && hostEpoch !== live.host.epoch) return fail("permission-denied", "host-changed");
  return null;
}

/**
 * Cierra de forma perezosa las ventanas vencidas (§8.2). No incrementa `rev`
 * si no hay cambios.
 * @param {Live} live
 * @param {number} now
 * @returns {{live: Live, changed: boolean}}
 */
export function closeExpiredWindows(live, now) {
  if (!live.round) return { live, changed: false };
  let changed = false;
  const next = clone(live);
  const round = /** @type {Round} */ (next.round);
  for (const t of PRIZE_TYPES) {
    const p = round.prizes[t];
    if (p.status === "window" && now >= /** @type {number} */ (p.windowClosesAt)) {
      p.status = "closed";
      changed = true;
    }
  }
  return changed ? { live: bump(next), changed } : { live, changed };
}

/** @param {Round} round */
function openWindows(round) {
  return PRIZE_TYPES.filter((t) => round.prizes[t].status === "window");
}

// ---------------------------------------------------------------------------
// Membresía y anfitrión (1C, O2, X3)
// ---------------------------------------------------------------------------

/**
 * Unión a la sala con cupo (C4). Idempotente para un miembro activo.
 * @param {Live} live
 * @param {string} uid
 * @param {{maxPlayers?: number}} [opts]
 * @returns {Result}
 */
export function applyJoin(live, uid, opts = {}) {
  const maxPlayers = opts.maxPlayers ?? DEFAULT_ENGINE_OPTIONS.maxPlayers;
  const status = live.roster[uid];
  if (status === "active") return { ok: true, live, info: "already-member" };
  if (status === "removed") return fail("permission-denied", "removed");
  if (activeMembers(live).length >= maxPlayers) return fail("resource-exhausted", "room-full");
  const next = clone(live);
  next.roster[uid] = "active";
  if (next.joinOrder[uid] === undefined) {
    next.seq += 1;
    next.joinOrder[uid] = next.seq;
  }
  next.scores[uid] ??= 0;
  return { ok: true, live: bump(next) };
}

/**
 * Elige al sucesor: miembro activo con conexión y unión más antigua.
 * @param {Live} live
 * @param {string} excludeUid
 * @param {ReadonlySet<string>} onlineUids
 */
function successorOf(live, excludeUid, onlineUids) {
  return activeMembers(live).find((u) => u !== excludeUid && onlineUids.has(u)) ?? null;
}

/**
 * Salida voluntaria. Si sale el anfitrión, el rol pasa al sucesor en la misma transacción.
 * @param {Live} live
 * @param {string} uid
 * @param {{onlineUids?: ReadonlySet<string>}} [opts]
 * @returns {Result}
 */
export function applyLeave(live, uid, opts = {}) {
  if (live.roster[uid] !== "active") return { ok: true, live, info: "not-member" };
  const next = clone(live);
  next.roster[uid] = "left";
  if (next.host.uid === uid) {
    const online = opts.onlineUids ?? new Set(activeMembers(next));
    const succ = successorOf(next, uid, online) ?? activeMembers(next).find((u) => u !== uid) ?? null;
    if (succ) next.host = { uid: succ, epoch: next.host.epoch + 1 };
  }
  return { ok: true, live: bump(next) };
}

/**
 * El anfitrión libera el cupo de un "fantasma" (A7). No transfiere porotos.
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @param {string} target
 * @returns {Result}
 */
export function applyRemove(live, uid, hostEpoch, target) {
  const g = hostGuard(live, uid, hostEpoch);
  if (g) return g;
  if (target === uid) return fail("invalid-argument", "cannot-remove-self");
  if (!live.roster[target]) return fail("not-found", "not-member");
  if (live.roster[target] === "removed") return { ok: true, live, info: "already-removed" };
  const next = clone(live);
  next.roster[target] = "removed";
  return { ok: true, live: bump(next) };
}

/**
 * Traspaso de anfitrión ausente (§9.6, O1). La ausencia la decide el servidor con
 * su propio reloj y se pasa ya calculada.
 * @param {Live} live
 * @param {string} callerUid
 * @param {{hostOnline: boolean, onlineUids: ReadonlySet<string>}} presence
 * @returns {Result}
 */
export function applyEnsureHost(live, callerUid, presence) {
  if (live.roster[callerUid] !== "active") return fail("permission-denied", "not-member");
  const hostActive = live.roster[live.host.uid] === "active";
  if (hostActive && presence.hostOnline) return { ok: true, live, info: "host-present" };
  const succ = successorOf(live, live.host.uid, presence.onlineUids);
  if (!succ) return { ok: true, live, info: "no-candidate" };
  const next = clone(live);
  next.host = { uid: succ, epoch: next.host.epoch + 1 };
  return { ok: true, live: bump(next), info: "transferred" };
}

// ---------------------------------------------------------------------------
// Rondas (1D, §7)
// ---------------------------------------------------------------------------

/**
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @param {unknown} rawSettings
 * @returns {Result}
 */
export function applyUpdateSettings(live, uid, hostEpoch, rawSettings) {
  const g = hostGuard(live, uid, hostEpoch);
  if (g) return g;
  if (live.phase !== "lobby" && live.phase !== "finished") return fail("failed-precondition", "round-in-progress");
  const settings = validateSettings(rawSettings);
  if (!settings) return fail("invalid-argument", "invalid-settings");
  const next = clone(live);
  next.nextSettings = settings;
  return { ok: true, live: bump(next) };
}

/**
 * Paso 3 de `newRound` (§7.4): avanza la ronda y pasa a `dealing`.
 * Si `roundId` ya avanzó responde `already-advanced` sin cambios.
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @param {number} expectedRoundId
 * @param {number} now
 * @returns {Result}
 */
export function applyNewRound(live, uid, hostEpoch, expectedRoundId, now) {
  const g = hostGuard(live, uid, hostEpoch);
  if (g) return g;
  if (live.roundId !== expectedRoundId) return fail("aborted", "already-advanced");
  if (live.phase !== "lobby" && live.phase !== "finished") return fail("failed-precondition", "round-in-progress");
  if (live.round && live.round.historyState !== "written") return fail("failed-precondition", "history-pending");
  const next = clone(live);
  next.roundId += 1;
  next.roundKey = roundKeyOf(next.roundId);
  next.phase = "dealing";
  next.round = {
    settings: clone(next.nextSettings),
    called: [],
    calledCount: 0,
    lastCallAt: 0,
    dealingStartedAt: now,
    startedAt: null,
    prizes: { fig1: openPrize(), fig2: openPrize(), full: openPrize() },
    closing: null,
    finishedAt: null,
    historyState: null,
  };
  return { ok: true, live: bump(next) };
}

/**
 * Paso 5 de `newRound`: cartones escritos → `playing`. Idempotente.
 * @param {Live} live
 * @param {string} roundKey
 * @param {number} now
 * @returns {Result}
 */
export function applyDealt(live, roundKey, now) {
  if (live.roundKey !== roundKey) return fail("failed-precondition", "stale-round");
  if (live.phase !== "dealing") return { ok: true, live, info: "already-dealt" };
  const next = clone(live);
  next.phase = "playing";
  /** @type {Round} */ (next.round).startedAt = now;
  return { ok: true, live: bump(next) };
}

/**
 * Canta una bola (§7.1, §8.2). Rechaza con `claim-window-open` mientras haya
 * una ventana de reclamación abierta (garantía de "misma bola").
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @param {number} expectedCount
 * @param {number} now
 * @param {() => number} rng Uniforme en [0, 1).
 * @param {{minCallIntervalMs?: number}} [opts]
 * @returns {Result}
 */
export function applyCall(live, uid, hostEpoch, expectedCount, now, rng, opts = {}) {
  const g = hostGuard(live, uid, hostEpoch);
  if (g) return g;
  if (live.phase !== "playing" || !live.round) return fail("failed-precondition", "not-playing");
  const { live: l2, changed } = closeExpiredWindows(live, now);
  const round = /** @type {Round} */ (l2.round);
  const extra = changed ? { live: l2 } : {};
  const open = openWindows(round);
  if (open.length > 0) {
    const until = Math.max(...open.map((t) => /** @type {number} */ (round.prizes[t].windowClosesAt)));
    return fail("failed-precondition", "claim-window-open", { retryAfterMs: until - now, ...extra });
  }
  if (round.calledCount !== expectedCount) return fail("aborted", "stale-count", extra);
  const minGap = opts.minCallIntervalMs ?? DEFAULT_ENGINE_OPTIONS.minCallIntervalMs;
  if (round.lastCallAt && now - round.lastCallAt < minGap) {
    return fail("failed-precondition", "too-soon", { retryAfterMs: minGap - (now - round.lastCallAt), ...extra });
  }
  const used = new Set(round.called);
  const remaining = [];
  for (let n = 1; n <= TOTAL_BALLS; n++) if (!used.has(n)) remaining.push(n);
  if (remaining.length === 0) return fail("failed-precondition", "no-balls-left", extra);
  const pick = remaining[Math.min(remaining.length - 1, Math.floor(rng() * remaining.length))];
  const next = l2 === live ? clone(live) : l2;
  const r = /** @type {Round} */ (next.round);
  r.called.push(pick);
  r.calledCount = r.called.length;
  r.lastCallAt = now;
  if (r.calledCount === TOTAL_BALLS) {
    next.phase = "closing";
    r.closing = { reason: "allBalls", closesAt: now + r.settings.finalWindowSec * 1000 };
  }
  return { ok: true, live: bump(next) };
}

/**
 * Reclamo de premio con política `sameBall` y ventanas (§8.2, X4, O3).
 * El cartón lo lee el servidor desde `roomPrivate` (nunca lo envía el cliente).
 * @param {Live} live
 * @param {string} uid
 * @param {string} roundKey
 * @param {PrizeType} type
 * @param {Card | null} card
 * @param {number} now
 * @returns {Result}
 */
export function applyClaim(live, uid, roundKey, type, card, now) {
  if (!PRIZE_TYPES.includes(type)) return fail("invalid-argument", "invalid-prize");
  if (live.roster[uid] !== "active") return fail("permission-denied", "not-member");
  if (live.roundKey !== roundKey || !live.round) return fail("failed-precondition", "stale-round");
  if (live.phase !== "playing" && live.phase !== "closing") return fail("failed-precondition", "not-playing");
  const { live: l2, changed } = closeExpiredWindows(live, now);
  const extra = changed ? { live: l2 } : {};
  const round = /** @type {Round} */ (l2.round);
  const prize = round.prizes[type];
  if (prize.winners[uid]) return { ok: true, live: l2, info: "already-awarded" };
  if (prize.status === "closed") return fail("failed-precondition", "prize-closed", extra);
  const closing = round.closing;
  if (l2.phase === "closing" && prize.status === "open" && closing?.reason === "allPrizes") {
    return fail("failed-precondition", "prize-closed", extra);
  }
  if (!card) return fail("failed-precondition", "no-card", extra);
  const ci = completionIndex(card, prizeCells(round.settings, type), round.called);
  if (ci === null) return fail("failed-precondition", "pattern-incomplete", extra);

  const next = l2 === live ? clone(live) : l2;
  const r = /** @type {Round} */ (next.round);
  const p = r.prizes[type];
  if (p.status === "open") {
    let closesAt = now + r.settings.claimWindowSec * 1000;
    if (r.closing) closesAt = Math.min(closesAt, r.closing.closesAt);
    p.status = "window";
    p.windowIndex = r.calledCount;
    p.windowBall = r.called[r.calledCount - 1];
    p.windowClosesAt = closesAt;
  } else if (ci > /** @type {number} */ (p.windowIndex)) {
    // No ocurre mientras callNumber esté bloqueado; se deja por defensa.
    return fail("failed-precondition", "pattern-incomplete", extra);
  }
  const points = prizePoints(r.settings, type);
  p.winners[uid] = { points, completionIndex: ci, completionBall: r.called[ci - 1], claimedAt: now };
  next.scores[uid] = (next.scores[uid] ?? 0) + points;

  if (next.phase === "playing" && PRIZE_TYPES.every((t) => r.prizes[t].status !== "open")) {
    const until = Math.max(...openWindows(r).map((t) => /** @type {number} */ (r.prizes[t].windowClosesAt)));
    next.phase = "closing";
    r.closing = { reason: "allPrizes", closesAt: until };
  }
  return { ok: true, live: bump(next) };
}

/**
 * Cierre manual (§7.3 caso 3) con margen de gracia.
 * @param {Live} live
 * @param {string} uid
 * @param {number | undefined} hostEpoch
 * @param {number} expectedRoundId
 * @param {number} now
 * @param {{manualCloseGraceMs?: number}} [opts]
 * @returns {Result}
 */
export function applyEndRound(live, uid, hostEpoch, expectedRoundId, now, opts = {}) {
  const g = hostGuard(live, uid, hostEpoch);
  if (g) return g;
  if (live.roundId !== expectedRoundId) return fail("failed-precondition", "stale-round");
  if (live.phase === "closing" || live.phase === "finished") return { ok: true, live, info: "already-closing" };
  if (live.phase !== "playing") return fail("failed-precondition", "not-playing");
  const { live: l2 } = closeExpiredWindows(live, now);
  const next = l2 === live ? clone(live) : l2;
  const r = /** @type {Round} */ (next.round);
  const grace = opts.manualCloseGraceMs ?? DEFAULT_ENGINE_OPTIONS.manualCloseGraceMs;
  const windows = openWindows(r).map((t) => /** @type {number} */ (r.prizes[t].windowClosesAt));
  next.phase = "closing";
  r.closing = { reason: "manual", closesAt: Math.max(now + grace, ...windows) };
  return { ok: true, live: bump(next) };
}

/**
 * Finaliza una ronda en `closing` vencida (§7.3 caso 4, X6). Idempotente.
 * @param {Live} live
 * @param {string} roundKey
 * @param {number} now
 * @returns {Result}
 */
export function applyFinalize(live, roundKey, now) {
  if (live.roundKey !== roundKey || !live.round) return fail("failed-precondition", "stale-round");
  if (live.phase === "finished") return { ok: true, live, info: "already-finished" };
  if (live.phase !== "closing" || !live.round.closing) return fail("failed-precondition", "not-closing");
  if (now < live.round.closing.closesAt) {
    return fail("failed-precondition", "too-soon", { retryAfterMs: live.round.closing.closesAt - now });
  }
  const next = clone(live);
  const r = /** @type {Round} */ (next.round);
  for (const t of PRIZE_TYPES) r.prizes[t].status = "closed";
  next.phase = "finished";
  r.finishedAt = now;
  r.historyState = "pending";
  return { ok: true, live: bump(next) };
}

/**
 * Marca el historial como escrito (X6) solo si la ronda coincide.
 * @param {Live} live
 * @param {string} roundKey
 * @returns {Result}
 */
export function applyHistoryWritten(live, roundKey) {
  if (live.roundKey !== roundKey || !live.round) return fail("failed-precondition", "stale-round");
  if (live.round.historyState === "written") return { ok: true, live, info: "already-written" };
  if (live.phase !== "finished") return fail("failed-precondition", "not-finished");
  const next = clone(live);
  /** @type {Round} */ (next.round).historyState = "written";
  return { ok: true, live: bump(next) };
}

/**
 * Registro inmutable de una ronda terminada. Es determinista: el mismo `live`
 * congelado produce siempre el mismo contenido (escritura idempotente).
 * @param {Live} live
 */
export function historyRecord(live) {
  const r = /** @type {Round} */ (live.round);
  /** @type {Record<string, any>} */
  const prizes = {};
  for (const t of PRIZE_TYPES) {
    const p = r.prizes[t];
    prizes[t] = {
      winners: p.winners,
      windowIndex: p.windowIndex ?? null,
      windowBall: p.windowBall ?? null,
      deserted: Object.keys(p.winners).length === 0,
    };
  }
  return {
    roundKey: live.roundKey,
    settings: r.settings,
    prizes,
    called: r.called,
    calledCount: r.calledCount,
    closingReason: r.closing?.reason ?? null,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
  };
}

/**
 * Invariante de puntaje (§14.6): la suma de porotos de cada jugador es igual a
 * la suma de sus premios en el historial más la ronda en curso.
 * @param {Live} live
 * @param {ReadonlyArray<ReturnType<typeof historyRecord>>} history
 */
export function scoreInvariantHolds(live, history) {
  /** @type {Record<string, number>} */
  const expected = {};
  const add = (/** @type {Record<string, {points: number}>} */ winners = {}) => {
    for (const [uid, w] of Object.entries(winners)) expected[uid] = (expected[uid] ?? 0) + w.points;
  };
  for (const h of history) for (const t of PRIZE_TYPES) add(h.prizes?.[t]?.winners ?? {});
  const current = live.round && !history.some((h) => h.roundKey === live.roundKey) ? live.round : null;
  if (current) for (const t of PRIZE_TYPES) add(current.prizes[t].winners);
  return Object.keys({ ...expected, ...live.scores }).every((uid) => (live.scores[uid] ?? 0) === (expected[uid] ?? 0));
}
