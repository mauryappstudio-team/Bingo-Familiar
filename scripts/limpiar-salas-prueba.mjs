// @ts-check
/**
 * Limpieza de salas de PRUEBA en el emulador local de Realtime Database.
 *
 * Solo funciona contra el emulador (host de bucle local o IP privada, puerto
 * 9000, proyecto "demo-"); se niega a ejecutarse con cualquier otra dirección.
 * Usa la credencial fija de administración del emulador ("Bearer owner"), que
 * no existe en Firebase real. No toca producción ni datos reales.
 *
 * Uso:
 *   node scripts/limpiar-salas-prueba.mjs              → borra salas vencidas
 *   node scripts/limpiar-salas-prueba.mjs --todas      → borra TODAS las salas del emulador
 *   node scripts/limpiar-salas-prueba.mjs --host 192.168.1.20
 */
import { fileURLToPath } from "node:url";
import { isPrivateIPv4 } from "./juego-local.mjs";

const PROJECT = "demo-bingo-familiar";
const PORT = 9000;

/** @param {string} host */
function assertEmulatorHost(host) {
  if (!(host === "127.0.0.1" || host === "localhost" || isPrivateIPv4(host))) {
    throw new Error(`Solo se limpia el emulador local o de la red local. Host recibido: "${host}".`);
  }
  if (!PROJECT.startsWith("demo-")) throw new Error("El proyecto debe ser demo-.");
}

/**
 * @param {{host?: string, todas?: boolean, roomIds?: string[], now?: number}} [opts]
 * @returns {Promise<{rooms: string[]}>}
 */
export async function limpiarSalasPrueba(opts = {}) {
  const host = opts.host ?? "127.0.0.1";
  assertEmulatorHost(host);
  const base = `http://${host}:${PORT}`;
  const headers = { Authorization: "Bearer owner" };
  const url = (/** @type {string} */ path, q = "") => `${base}/${path}.json?ns=${PROJECT}${q}`;
  const get = async (/** @type {string} */ path, q = "") => (await (await fetch(url(path, q), { headers })).json()) ?? {};

  const now = opts.now ?? Date.now();
  const rooms = /** @type {Record<string, any>} */ (await get("rooms", "&shallow=true"));
  /** @type {string[]} */
  const targets = [];
  for (const roomId of opts.roomIds ?? Object.keys(rooms)) {
    if (!rooms[roomId]) continue;
    const meta = await get(`rooms/${roomId}/meta`);
    const expired = typeof meta?.expiresAt !== "number" || meta.expiresAt <= now;
    if (opts.todas || opts.roomIds || expired) targets.push(roomId);
  }
  if (targets.length === 0) return { rooms: [] };

  const codes = /** @type {Record<string, any>} */ (await get("roomCodes"));
  const userRooms = /** @type {Record<string, any>} */ (await get("userRooms"));
  /** @type {Record<string, null>} */
  const patch = {};
  const set = new Set(targets);
  for (const id of targets) {
    patch[`rooms/${id}`] = null;
    patch[`roomPrivate/${id}`] = null;
  }
  for (const [code, e] of Object.entries(codes)) if (set.has(e?.roomId)) patch[`roomCodes/${code}`] = null;
  for (const [uid, u] of Object.entries(userRooms)) if (set.has(u?.current?.roomId)) patch[`userRooms/${uid}/current`] = null;
  const res = await fetch(url(""), { method: "PATCH", headers, body: JSON.stringify(patch) });
  if (!res.ok) throw new Error(`No se pudo limpiar (${res.status}).`);
  return { rooms: targets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const hostIdx = args.indexOf("--host");
  const host = hostIdx >= 0 ? args[hostIdx + 1] : "127.0.0.1";
  limpiarSalasPrueba({ host, todas: args.includes("--todas") })
    .then((r) => console.log(`Salas de prueba borradas: ${r.rooms.length}`))
    .catch((e) => {
      console.error(String(e?.message ?? e));
      process.exit(1);
    });
}
