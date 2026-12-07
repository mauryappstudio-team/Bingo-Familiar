// @ts-check
/**
 * Cliente de las Cloud Functions (callables) del juego, contra el emulador.
 *
 * Usa el protocolo de las funciones invocables por HTTP (POST {data} con el
 * token de Firebase Auth), sin módulos extra del SDK. Reintenta solo errores
 * transitorios y, en `createRoom`, reutiliza el mismo `requestId` para que el
 * servidor no cree dos salas (idempotencia X5).
 *
 * Funciona en contextos no seguros (http://192.168.x.x en la red local): no usa
 * crypto.randomUUID ni otras API que exijan https.
 */

/** Errores que vale la pena reintentar con el mismo pedido. */
const TRANSIENT = new Set(["unavailable", "deadline-exceeded", "internal", "network"]);
/** Razones de `aborted` que el servidor marca como seguras de reintentar. */
const RETRY_REASONS = new Set(["in-progress", "lease-lost", "retry"]);

/** Mensajes en español por razón (details.reason) del servidor. */
export const MENSAJES = Object.freeze({
  "room-not-found": "No encontramos esa sala. Revisa el código.",
  "room-expired": "La sala ya terminó. Crea una nueva.",
  "room-full": "La sala está llena (máximo 30 jugadores).",
  "invalid-code": "El código tiene 5 letras o números.",
  "invalid-name": "Escribe un nombre de 1 a 16 caracteres.",
  "not-member": "Ya no eres parte de esta sala.",
  removed: "El anfitrión te sacó de la sala.",
  "not-host": "Solo el anfitrión puede hacer eso.",
  "host-changed": "Cambió el anfitrión de la sala.",
  "claim-window-open": "Espera: hay un premio en revisión.",
  "too-soon": "Un momento antes de la siguiente bola.",
  "stale-count": "Otra bola ya salió; actualizando.",
  "pattern-incomplete": "Todavía no completas esa figura.",
  "prize-closed": "Ese premio ya se cerró.",
  "no-card": "Aún no tienes cartón en esta ronda.",
  "round-in-progress": "Hay una ronda en curso.",
  "history-pending": "Guardando la ronda anterior; intenta de nuevo.",
  "no-balls-left": "Ya salieron todas las bolas.",
  "rate-limited": "Demasiados intentos. Espera un poco.",
  maintenance: "Mantenimiento en curso.",
  network: "Sin conexión con el servidor local. Revisa la Wi-Fi.",
});

export class ApiError extends Error {
  /**
   * @param {string} code
   * @param {string} reason
   * @param {{retryAfterMs?: number}} [extra]
   */
  constructor(code, reason, extra = {}) {
    super(MENSAJES[/** @type {keyof typeof MENSAJES} */ (reason)] ?? `Error: ${reason || code}`);
    this.name = "ApiError";
    this.code = code;
    this.reason = reason;
    this.retryAfterMs = extra.retryAfterMs;
  }
}

/** Identificador UUID v4 con crypto.getRandomValues (disponible también en http). */
export function uuidv4() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Convierte "INVALID_ARGUMENT" en "invalid-argument". @param {string} status */
function codeOf(status) {
  return String(status ?? "internal").toLowerCase().replace(/_/g, "-");
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{functionsUrl: string, getToken: () => Promise<string>, fetchImpl?: typeof fetch, maxAttempts?: number, timeoutMs?: number}} opts
 */
export function createApi(opts) {
  const doFetch = opts.fetchImpl ?? ((/** @type {any} */ u, /** @type {any} */ i) => fetch(u, i));
  const maxAttempts = opts.maxAttempts ?? 4;
  const timeoutMs = opts.timeoutMs ?? 15000;

  /**
   * Una llamada sin reintentos.
   * @param {string} name
   * @param {unknown} data
   */
  async function once(name, data) {
    const token = await opts.getToken();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    /** @type {Response} */
    let res;
    try {
      res = await doFetch(`${opts.functionsUrl}/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ data }),
        signal: ctrl.signal,
      });
    } catch {
      throw new ApiError("network", "network");
    } finally {
      clearTimeout(timer);
    }
    /** @type {any} */
    const body = await res.json().catch(() => null);
    if (body && "result" in body && res.ok) return body.result;
    const err = body?.error ?? {};
    const code = codeOf(err.status ?? (res.status >= 500 ? "UNAVAILABLE" : "INTERNAL"));
    throw new ApiError(code, err.details?.reason ?? err.message ?? code, { retryAfterMs: err.details?.retryAfterMs });
  }

  /**
   * Llamada con reintentos para errores transitorios (mismos datos en cada intento).
   * @param {string} name
   * @param {Record<string, unknown>} data
   */
  async function call(name, data) {
    /** @type {unknown} */
    let last;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await once(name, data);
      } catch (e) {
        last = e;
        const err = /** @type {ApiError} */ (e);
        const retriable = TRANSIENT.has(err.code) || (err.code === "aborted" && RETRY_REASONS.has(err.reason));
        if (!retriable || attempt === maxAttempts) throw e;
        const wait = Math.min(4000, err.retryAfterMs ?? 300 * 2 ** (attempt - 1));
        await sleep(wait + Math.floor(Math.random() * 150));
      }
    }
    throw last;
  }

  return {
    call,
    /** @param {string} name */
    createRoom: (name) => call("createRoom", { requestId: uuidv4(), name }),
    /** @param {string} code @param {string} [name] */
    joinRoom: (code, name) => call("joinRoom", name ? { code, name } : { code }),
    /** @param {string} roomId @param {string} name */
    renameMember: (roomId, name) => call("renameMember", { roomId, name }),
    /** @param {string} roomId */
    leaveRoom: (roomId) => call("leaveRoom", { roomId }),
    /** @param {string} roomId @param {string} uid @param {number} hostEpoch */
    removeMember: (roomId, uid, hostEpoch) => call("removeMember", { roomId, uid, hostEpoch }),
    /** @param {string} roomId */
    ensureHost: (roomId) => call("ensureHost", { roomId }),
    /** @param {string} roomId @param {number} expectedRoundId @param {number} hostEpoch */
    newRound: (roomId, expectedRoundId, hostEpoch) => call("newRound", { roomId, expectedRoundId, hostEpoch }),
    /** @param {string} roomId @param {string} roundKey */
    resumeDealing: (roomId, roundKey) => call("resumeDealing", { roomId, roundKey }),
    /** @param {string} roomId @param {number} expectedCount @param {number} hostEpoch */
    callNumber: (roomId, expectedCount, hostEpoch) => once("callNumber", { roomId, expectedCount, hostEpoch }),
    /** @param {string} roomId @param {string} roundKey @param {string} type */
    claimPrize: (roomId, roundKey, type) => call("claimPrize", { roomId, roundKey, type }),
    /** @param {string} roomId @param {number} expectedRoundId @param {number} hostEpoch */
    endRound: (roomId, expectedRoundId, hostEpoch) => call("endRound", { roomId, expectedRoundId, hostEpoch }),
    /** @param {string} roomId @param {string} roundKey */
    finalizeRound: (roomId, roundKey) => call("finalizeRound", { roomId, roundKey }),
  };
}
