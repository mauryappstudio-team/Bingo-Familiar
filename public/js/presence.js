// @ts-check
/**
 * Presencia por pestaña con ranuras `s0…s4` (O1).
 *
 * - Cada pestaña ocupa una ranura `rooms/{roomId}/presence/{uid}/slots/sN` con
 *   `{at: hora del servidor, tab}` y renueva `at` y `lastSeen` cada 30 s.
 * - Al desconectarse, `onDisconnect` borra la ranura y deja `lastSeen`.
 * - En cada latido se borran ranuras propias vencidas (> 75 s) de pestañas que
 *   se cerraron sin avisar (limpieza de ranuras viejas).
 * - La ranura se reserva con Web Locks si el navegador lo permite (https o
 *   localhost). En http de red local (Android por IP) no existe navigator.locks:
 *   se elige la ranura libre o vencida más baja, o la propia si ya estaba.
 */
import {
  onDisconnect,
  ref,
  serverTimestamp,
  update,
} from "../vendor/firebase/13.4.0/firebase-database.js";

import { SLOTS, pickSlot, staleSlots, newTabId } from "./presence-view.js";

export { SLOTS, pickSlot, staleSlots, newTabId };

export const HEARTBEAT_MS = 30 * 1000;

/**
 * Intenta reservar una ranura con Web Locks; devuelve null si no hay soporte.
 * @param {string} roomId
 * @returns {Promise<string | null>}
 */
async function lockSlot(roomId) {
  /** @type {any} */
  const locks = typeof navigator !== "undefined" ? /** @type {any} */ (navigator).locks : undefined;
  if (!locks?.request) return null;
  for (const slot of SLOTS) {
    const got = await new Promise((resolve) => {
      locks
        .request(`bingo-familiar:${roomId}:${slot}`, { ifAvailable: true }, (/** @type {any} */ lock) => {
          if (!lock) {
            resolve(false);
            return undefined;
          }
          resolve(true);
          return new Promise(() => {}); // se mantiene mientras viva la pestaña
        })
        .catch(() => resolve(false));
    });
    if (got) return slot;
  }
  return null;
}

/**
 * @param {{db: import("../vendor/firebase/13.4.0/firebase-database.js").Database, roomId: string, uid: string,
 *          getSlots: () => Record<string, any> | null, serverNow: () => number, onError?: (e: unknown) => void}} opts
 */
export function startPresence(opts) {
  const tab = newTabId();
  const base = `rooms/${opts.roomId}/presence/${opts.uid}`;
  /** @type {string | null} */
  let slot = null;
  /** @type {any} */
  let timer = null;
  let stopped = false;

  async function beat() {
    if (stopped) return;
    try {
      if (!slot) slot = (await lockSlot(opts.roomId)) ?? pickSlot(opts.getSlots(), tab, opts.serverNow());
      const od = onDisconnect(ref(opts.db, base));
      await od.cancel();
      await od.update({ [`slots/${slot}`]: null, lastSeen: serverTimestamp() });
      /** @type {Record<string, any>} */
      const patch = { [`slots/${slot}`]: { at: serverTimestamp(), tab }, lastSeen: serverTimestamp() };
      for (const k of staleSlots(opts.getSlots(), slot, opts.serverNow())) patch[`slots/${k}`] = null;
      await update(ref(opts.db, base), patch);
    } catch (e) {
      opts.onError?.(e);
    }
  }

  beat();
  timer = setInterval(beat, HEARTBEAT_MS);

  return {
    tab,
    get slot() {
      return slot;
    },
    /** Latido inmediato (al reconectar). */
    beat,
    /** Detiene la presencia y borra la ranura propia (al salir de la sala). */
    async stop() {
      stopped = true;
      clearInterval(timer);
      try {
        await onDisconnect(ref(opts.db, base)).cancel();
        if (slot) await update(ref(opts.db, base), { [`slots/${slot}`]: null, lastSeen: serverTimestamp() });
      } catch {
        // Si ya no somos miembros, las reglas lo rechazan: no hay nada que limpiar.
      }
    },
  };
}
