// @ts-check
/**
 * Controlador de sala del cliente real (entrega 1E).
 *
 * - Escucha en vivo: meta, members, live, presence, history (últimas 10) y el
 *   cartón propio de la ronda actual (6 listeners).
 * - Toda acción va a las Cloud Functions (`api.js`); el cliente nunca escribe
 *   estado de juego, solo su propia presencia.
 * - Mantenimiento automático desde cualquier cliente: finaliza rondas vencidas,
 *   reanuda repartos trabados y pide el traspaso de anfitrión si el actual se
 *   ausentó (> 90 s), igual que el servidor lo exige.
 * - Reconexión: el servidor guarda `userRooms/{uid}/current`; al volver se llama
 *   a `joinRoom` sin nombre y el servidor devuelve el mismo cartón (semilla HMAC).
 */
import { TIMINGS, completionIndex, normalizeName, prizeCells } from "./shared/bingo-core.js";
import { normalizeLive } from "./shared/bingo-engine.js";
import {
  get,
  limitToLast,
  off,
  onValue,
  query,
  ref,
} from "../vendor/firebase/13.4.0/firebase-database.js";
import { hostOnline } from "./presence-view.js";
import { startPresence } from "./presence.js";

/** @typedef {import("./shared/bingo-engine.js").Live} Live */
/** @typedef {"fig1" | "fig2" | "full"} PrizeType */

export const PRIZES = /** @type {const} */ (["fig1", "fig2", "full"]);
const LAST_ROOM_KEY = "bingo-familiar:ultima-sala";

/**
 * @param {{db: any, uid: string, api: ReturnType<typeof import("./api.js").createApi>, onChange: (s: any) => void, onEvent?: (e: {type: string, [k: string]: any}) => void}} opts
 */
export function createRoomController(opts) {
  const { db, uid, api } = opts;
  const state = {
    /** @type {string | null} */ roomId: null,
    /** @type {string | null} */ code: null,
    /** @type {any} */ meta: null,
    /** @type {Record<string, any>} */ members: {},
    /** @type {Live | null} */ live: null,
    /** @type {Record<string, any>} */ presence: {},
    /** @type {any[]} */ history: [],
    /** @type {number[][] | null} */ card: null,
    /** @type {string | null} */ cardKey: null,
    connected: false,
    serverOffset: 0,
    /** @type {string | null} */ kicked: null,
  };
  /** @type {Array<() => void>} */
  let unsubs = [];
  /** @type {(() => void) | null} */
  let cardUnsub = null;
  /** @type {ReturnType<typeof startPresence> | null} */
  let presence = null;
  /** @type {any} */
  let maintTimer = null;
  /** @type {Set<string>} */
  const inFlight = new Set();
  let lastEnsureHost = 0;

  const serverNow = () => Date.now() + state.serverOffset;
  const emit = () => opts.onChange(state);

  // Hora del servidor y estado de conexión (no dependen de la sala).
  const infoOffset = ref(db, ".info/serverTimeOffset");
  const infoConn = ref(db, ".info/connected");
  onValue(infoOffset, (s) => {
    state.serverOffset = Number(s.val()) || 0;
  });
  onValue(infoConn, (s) => {
    const was = state.connected;
    state.connected = s.val() === true;
    if (!was && state.connected && presence) presence.beat();
    emit();
  });

  /** @param {string} key @param {() => Promise<unknown>} fn */
  async function once(key, fn) {
    if (inFlight.has(key)) return;
    inFlight.add(key);
    try {
      await fn();
    } catch (e) {
      opts.onEvent?.({ type: "maintenance-error", key, error: e });
    } finally {
      inFlight.delete(key);
    }
  }

  function subscribeCard() {
    const l = state.live;
    const key = l && ["dealing", "playing", "closing", "finished"].includes(l.phase) ? l.roundKey : null;
    if (key === state.cardKey) return;
    cardUnsub?.();
    cardUnsub = null;
    state.cardKey = key;
    state.card = null;
    if (!key || !state.roomId) return;
    const r = ref(db, `roomPrivate/${state.roomId}/cards/${key}/${uid}`);
    onValue(
      r,
      (s) => {
        state.card = s.val();
        emit();
      },
      () => {
        // La regla solo deja leer el cartón de la ronda actual: al cambiar de
        // ronda el listener anterior se corta; no es un error para el jugador.
        state.card = null;
      },
    );
    cardUnsub = () => off(r);
  }

  /** Tareas que cualquier miembro puede pedir al servidor (todas idempotentes). */
  function maintenance() {
    const l = state.live;
    const roomId = state.roomId;
    if (!l || !roomId || !state.connected) return;
    const now = serverNow();
    const round = l.round;
    if (l.phase === "closing" && round?.closing && now >= round.closing.closesAt + 400) {
      once(`finalize:${l.roundKey}`, () => api.finalizeRound(roomId, l.roundKey));
    }
    if (l.phase === "finished" && round?.historyState === "pending") {
      once(`finalize:${l.roundKey}`, () => api.finalizeRound(roomId, l.roundKey));
    }
    if (l.phase === "dealing" && round && now - round.dealingStartedAt > TIMINGS.dealingStuckSec * 1000) {
      once(`deal:${l.roundKey}`, () => api.resumeDealing(roomId, l.roundKey));
    }
    if (l.host.uid !== uid && !hostOnline(state.presence, l.host.uid, now) && Date.now() - lastEnsureHost > 15000) {
      lastEnsureHost = Date.now();
      once("ensureHost", () => api.ensureHost(roomId));
    }
  }

  function detach() {
    for (const u of unsubs) u();
    unsubs = [];
    cardUnsub?.();
    cardUnsub = null;
    clearInterval(maintTimer);
    maintTimer = null;
    presence?.stop();
    presence = null;
  }

  /** @param {string} roomId @param {string} code */
  function attach(roomId, code) {
    detach();
    Object.assign(state, { roomId, code, meta: null, members: {}, live: null, presence: {}, history: [], card: null, cardKey: null, kicked: null });
    try {
      localStorage.setItem(LAST_ROOM_KEY, code);
    } catch {
      // Sin almacenamiento local: la reconexión usa userRooms/{uid}/current.
    }
    /** @param {any} r @param {(v: any) => void} set */
    const listen = (r, set) => {
      onValue(
        r,
        (s) => {
          set(s.val());
          emit();
        },
        () => {
          // Permiso denegado: ya no somos miembros activos (salida o expulsión).
          state.kicked = state.kicked ?? "not-member";
          emit();
        },
      );
      unsubs.push(() => off(r));
    };
    const base = `rooms/${roomId}`;
    listen(ref(db, `${base}/meta`), (v) => (state.meta = v));
    listen(ref(db, `${base}/members`), (v) => (state.members = v ?? {}));
    listen(ref(db, `${base}/presence`), (v) => (state.presence = v ?? {}));
    listen(query(ref(db, `${base}/history`), limitToLast(10)), (v) => {
      state.history = Object.entries(v ?? {})
        .map(([k, h]) => ({ key: k, ...h }))
        .sort((a, b) => (a.key < b.key ? 1 : -1));
    });
    listen(ref(db, `${base}/live`), (v) => {
      const prev = state.live;
      state.live = normalizeLive(v);
      if (state.live && state.live.roster[uid] && state.live.roster[uid] !== "active") state.kicked = state.live.roster[uid];
      subscribeCard();
      opts.onEvent?.({ type: "live", prev, live: state.live });
    });
    presence = startPresence({
      db,
      roomId,
      uid,
      getSlots: () => state.presence?.[uid]?.slots ?? null,
      serverNow,
      onError: (e) => opts.onEvent?.({ type: "presence-error", error: e }),
    });
    maintTimer = setInterval(maintenance, 1000);
  }

  /** Último código conocido (servidor primero, luego este navegador). */
  async function lastRoom() {
    try {
      const cur = (await get(ref(db, `userRooms/${uid}/current`))).val();
      if (cur?.code) return /** @type {string} */ (cur.code);
    } catch {
      // Sin permiso o sin conexión: se intenta con el almacenamiento local.
    }
    try {
      return localStorage.getItem(LAST_ROOM_KEY);
    } catch {
      return null;
    }
  }

  function forget() {
    try {
      localStorage.removeItem(LAST_ROOM_KEY);
    } catch {
      // nada
    }
  }

  const live = () => /** @type {Live} */ (state.live);
  const roomId = () => /** @type {string} */ (state.roomId);

  return {
    state,
    serverNow,
    /** @param {string} name */
    async create(name) {
      const r = await api.createRoom(name);
      attach(r.roomId, r.code);
      return r;
    },
    /** @param {string} code @param {string} [name] */
    async join(code, name) {
      const r = await api.joinRoom(code.trim().toUpperCase(), name);
      attach(r.roomId, r.code);
      return r;
    },
    /** Reconexión automática a la última sala; devuelve null si no hay. */
    async resume() {
      const code = await lastRoom();
      if (!code) return null;
      try {
        return await this.join(code);
      } catch (e) {
        forget();
        throw e;
      }
    },
    async leave() {
      const id = state.roomId;
      detach();
      forget();
      Object.assign(state, { roomId: null, code: null, live: null, card: null });
      if (id) await api.leaveRoom(id);
      emit();
    },
    /** @param {string} name */
    rename: (name) => api.renameMember(roomId(), /** @type {string} */ (normalizeName(name))),
    newRound: () => api.newRound(roomId(), live().roundId, live().host.epoch),
    callNumber: () => api.callNumber(roomId(), live().round?.calledCount ?? 0, live().host.epoch),
    endRound: () => api.endRound(roomId(), live().roundId, live().host.epoch),
    /** @param {PrizeType} type */
    claim: (type) => api.claimPrize(roomId(), live().roundKey, type),
    /** @param {string} target */
    remove: (target) => api.removeMember(roomId(), target, live().host.epoch),
    /** Premios que el cartón propio ya completa y que siguen abiertos o en ventana. */
    claimable() {
      const l = state.live;
      const card = state.card;
      if (!l?.round || !card || (l.phase !== "playing" && l.phase !== "closing")) return [];
      return PRIZES.filter((t) => {
        const p = l.round?.prizes[t];
        if (!p || p.status === "closed" || p.winners[uid]) return false;
        return completionIndex(card, prizeCells(/** @type {any} */ (l.round).settings, t), /** @type {any} */ (l.round).called) !== null;
      });
    },
    isHost: () => state.live?.host.uid === uid,
    /** @param {string} u */
    online: (u) => hostOnline(state.presence, u, serverNow(), 0),
    detach,
  };
}
