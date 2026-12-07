// @ts-check
/**
 * Cartones deterministas (§9.3): cartón = f(semilla secreta de la ronda, uid).
 * Reintentos, `resumeDealing` y llegadas tardías producen exactamente el mismo
 * cartón, y sin la semilla no se puede predecir el cartón de otro jugador.
 */
import { createHmac, randomBytes } from "node:crypto";
import { cardFromSource } from "../../shared/bingo-core.js";

/** Semilla nueva: 32 bytes aleatorios en base64. */
export function newSeed() {
  return randomBytes(32).toString("base64");
}

/**
 * Flujo de enteros de 32 bits: HMAC-SHA256(semilla, uid ":" contador).
 * @param {string} seed base64
 * @param {string} uid
 * @returns {() => number}
 */
export function hmacStream(seed, uid) {
  const key = Buffer.from(seed, "base64");
  let counter = 0;
  /** @type {number[]} */
  let pool = [];
  return () => {
    if (pool.length === 0) {
      const block = createHmac("sha256", key).update(`${uid}:${counter++}`).digest();
      for (let i = 0; i < block.length; i += 4) pool.push(block.readUInt32BE(i));
    }
    return /** @type {number} */ (pool.shift());
  };
}

/**
 * @param {string} seed
 * @param {string} uid
 */
export function deriveCard(seed, uid) {
  return cardFromSource(hmacStream(seed, uid));
}
