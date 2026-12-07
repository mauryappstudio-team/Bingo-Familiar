// @ts-check
/**
 * Lectura de presencia con la hora del servidor, igual que `readPresence` de
 * las funciones (O1). Módulo puro: se prueba en Node.
 */
export const SLOT_TTL_MS = 75 * 1000;
export const HOST_ABSENT_MS = 90 * 1000;

/**
 * En línea = alguna ranura con `at` de hace menos de 75 s, o `lastSeen` de hace
 * menos de `lastSeenMs` (90 s para decidir si el anfitrión se ausentó; 0 para
 * mostrar el punto verde en la lista de jugadores).
 * @param {Record<string, any> | null | undefined} presence
 * @param {string} uid
 * @param {number} serverNow
 * @param {number} [lastSeenMs]
 */
export function hostOnline(presence, uid, serverNow, lastSeenMs = HOST_ABSENT_MS) {
  const p = presence?.[uid];
  if (!p) return false;
  const slots = Object.values(p.slots ?? {});
  if (slots.some((s) => typeof s?.at === "number" && serverNow - s.at < SLOT_TTL_MS)) return true;
  return lastSeenMs > 0 && typeof p.lastSeen === "number" && serverNow - p.lastSeen < lastSeenMs;
}

export const SLOTS = ["s0", "s1", "s2", "s3", "s4"];

/** Identificador de pestaña válido para las reglas: [A-Za-z0-9_-]{8,24}. */
export function newTabId() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => alphabet[x & 63]).join("");
}

/**
 * Elige ranura a partir de las ranuras vistas (función pura, probada aparte).
 * @param {Record<string, {at?: number, tab?: string} | null> | null} slots
 * @param {string} tab
 * @param {number} serverNow
 * @returns {string}
 */
export function pickSlot(slots, tab, serverNow) {
  const s = slots ?? {};
  const mine = SLOTS.find((k) => s[k]?.tab === tab);
  if (mine) return mine;
  const free = SLOTS.find((k) => !s[k] || typeof s[k]?.at !== "number" || serverNow - /** @type {number} */ (s[k]?.at) >= SLOT_TTL_MS);
  if (free) return free;
  // Todas ocupadas y vigentes: se reutiliza la más antigua.
  return SLOTS.reduce((a, b) => ((s[a]?.at ?? 0) <= (s[b]?.at ?? 0) ? a : b));
}

/**
 * Ranuras propias vencidas que conviene borrar.
 * @param {Record<string, {at?: number, tab?: string} | null> | null} slots
 * @param {string} keep
 * @param {number} serverNow
 */
export function staleSlots(slots, keep, serverNow) {
  return SLOTS.filter((k) => k !== keep && slots?.[k] && serverNow - (slots[k]?.at ?? 0) >= SLOT_TTL_MS);
}

