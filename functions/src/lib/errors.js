// @ts-check
/**
 * Errores de dominio. `index.js` los traduce a `HttpsError` con el mismo código
 * y `details: { reason, retryAfterMs }`, para que el cliente muestre mensajes
 * en español sin depender del texto.
 */
export class AppError extends Error {
  /**
   * @param {import("../../shared/bingo-engine.js").ErrorCode | "unauthenticated" | "unavailable"} code
   * @param {string} reason
   * @param {{retryAfterMs?: number}} [extra]
   */
  constructor(code, reason, extra = {}) {
    super(`${code}: ${reason}`);
    this.name = "AppError";
    this.code = code;
    this.reason = reason;
    this.retryAfterMs = extra.retryAfterMs;
  }
}

/**
 * Convierte un resultado fallido del motor en un AppError.
 * @param {import("../../shared/bingo-engine.js").Fail} r
 */
export function fromFail(r) {
  return new AppError(r.code, r.reason, { retryAfterMs: r.retryAfterMs });
}
