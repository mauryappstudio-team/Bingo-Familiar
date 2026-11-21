// @ts-check
/**
 * Núcleo compartido de Bingo Familiar Chile (fuente canónica).
 *
 * Este archivo es la ÚNICA fuente de verdad de la lógica pura del juego.
 * Se copia, sin cambios, a `public/js/shared/` (cliente) y, desde la
 * entrega 1C, a `functions/shared/` (servidor) mediante
 * `npm run sync-shared`. CI verifica que todas las copias sean idénticas
 * (`npm run check:shared`). No edite las copias: edite este archivo.
 *
 * Reglas del núcleo:
 *  - Solo funciones puras: sin E/S, sin Date.now(), sin Math.random(), sin DOM.
 *  - Sin dependencias externas: debe funcionar igual en el navegador y en Node.
 *  - Juego exclusivamente recreativo: los porotos no tienen valor monetario.
 *
 * Entrega 1A: constantes y utilidades básicas. La validación de figuras,
 * patrones y la normalización del estado se agregan en la entrega 1D.
 */

/** Versión del esquema de datos que entiende este núcleo. */
export const SCHEMA_VERSION = 3;

/** Letras de las columnas del cartón. */
export const COLUMNS = /** @type {const} */ (["B", "I", "N", "G", "O"]);

/** Cantidad total de bolas. */
export const TOTAL_BALLS = 75;

/** Bolas por columna (B: 1-15, I: 16-30, N: 31-45, G: 46-60, O: 61-75). */
export const BALLS_PER_COLUMN = 15;

/** Tamaño del cartón (5 × 5). */
export const CARD_SIZE = 5;

/** Posición de la casilla libre central (⭐). */
export const FREE_CELL = Object.freeze({ c: 2, r: 2 });

/** Tipos de premio. */
export const PRIZE_TYPES = /** @type {const} */ (["fig1", "fig2", "full"]);

/**
 * Porotos por defecto de cada premio (decisión aprobada C3).
 * @type {Readonly<Record<"fig1" | "fig2" | "full", number>>}
 */
export const DEFAULT_PRIZE_POINTS = Object.freeze({ fig1: 50, fig2: 100, full: 300 });

/**
 * Límites que el servidor aplicará a los porotos configurables.
 * @type {Readonly<Record<"fig1" | "fig2" | "full", Readonly<{min: number, max: number, step: number}>>>}
 */
export const PRIZE_POINT_LIMITS = Object.freeze({
  fig1: Object.freeze({ min: 10, max: 200, step: 10 }),
  fig2: Object.freeze({ min: 10, max: 300, step: 10 }),
  full: Object.freeze({ min: 50, max: 1000, step: 10 }),
});

/** Máximo de jugadores por sala (decisión aprobada C4). */
export const MAX_PLAYERS = 30;

/** Largo del código de sala (decisión aprobada C5). */
export const ROOM_CODE_LENGTH = 5;

/** Alfabeto del código de sala: sin caracteres confusos (0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Tiempos del juego en segundos (decisiones aprobadas). */
export const TIMINGS = Object.freeze({
  /** Ventana de reclamación sameBall. */
  claimWindowSec: 5,
  /** Ventana final tras cantar la bola 75. */
  finalWindowSec: 15,
  /** Margen del cierre manual de ronda. */
  manualCloseGraceSec: 5,
  /** Intervalo mínimo entre bolas. */
  minCallIntervalSec: 2,
  /** Tiempo sin conexiones para traspasar el rol de anfitrión. */
  hostAbsentSec: 90,
  /** Tiempo en "repartiendo" antes de reanudar el reparto. */
  dealingStuckSec: 20,
});

/**
 * Columna (0-4) a la que pertenece una bola.
 * @param {number} ball Número de bola entre 1 y 75.
 * @returns {number} Índice de columna entre 0 y 4.
 * @throws {RangeError} Si la bola no es válida.
 */
export function columnOf(ball) {
  if (!isValidBall(ball)) throw new RangeError(`Bola inválida: ${ball}`);
  return Math.floor((ball - 1) / BALLS_PER_COLUMN);
}

/**
 * Indica si un valor es una bola válida (entero entre 1 y 75).
 * @param {unknown} value
 * @returns {value is number}
 */
export function isValidBall(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 1 && /** @type {number} */ (value) <= TOTAL_BALLS;
}

/**
 * Etiqueta legible de una bola, por ejemplo "B7" o "O75".
 * @param {number} ball
 * @returns {string}
 */
export function ballLabel(ball) {
  return `${COLUMNS[columnOf(ball)]}${ball}`;
}

/**
 * Clave de ronda usada en rutas y reglas: "r0001", "r0002", …
 * @param {number} roundId Entero mayor o igual a 0.
 * @returns {string}
 * @throws {RangeError} Si roundId no es un entero entre 0 y 9999.
 */
export function roundKeyOf(roundId) {
  if (!Number.isInteger(roundId) || roundId < 0 || roundId > 9999) {
    throw new RangeError(`roundId inválido: ${roundId}`);
  }
  return `r${String(roundId).padStart(4, "0")}`;
}

/**
 * Indica si un texto tiene el formato de un código de sala válido.
 * @param {unknown} code
 * @returns {code is string}
 */
export function isValidRoomCode(code) {
  if (typeof code !== "string" || code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/**
 * Indica si un valor de porotos es válido para un premio según los límites.
 * @param {"fig1" | "fig2" | "full"} type
 * @param {unknown} points
 * @returns {boolean}
 */
export function isValidPrizePoints(type, points) {
  const limits = PRIZE_POINT_LIMITS[type];
  if (!limits || !Number.isInteger(points)) return false;
  const p = /** @type {number} */ (points);
  return p >= limits.min && p <= limits.max && p % limits.step === 0;
}
