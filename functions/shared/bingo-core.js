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
 * Entrega 1A: constantes y utilidades básicas.
 * Entrega 1C/1D: nombres, figuras, cartones a partir de una fuente de
 * aleatoriedad inyectada, bola de completado (X4) y normalización de `live`.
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

// ---------------------------------------------------------------------------
// Entrega 1C/1D
// ---------------------------------------------------------------------------

/** Largo máximo del nombre de un jugador (§6.3). */
export const NAME_MAX_LENGTH = 16;

/** Largo máximo del nombre de una figura (§8.1). */
export const PATTERN_NAME_MAX_LENGTH = 28;

/**
 * Normaliza un nombre visible (jugador o figura). Devuelve `null` si no es válido.
 * Quita caracteres de control e invisibles, colapsa espacios y rechaza `<` y `>`.
 * @param {unknown} raw
 * @param {number} [maxLength]
 * @returns {string | null}
 */
export function normalizeName(raw, maxLength = NAME_MAX_LENGTH) {
  if (typeof raw !== "string") return null;
  const s = raw.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/gu, " ").trim();
  const len = [...s].length;
  if (len < 1 || len > maxLength || /[<>]/.test(s)) return null;
  return s;
}

/**
 * @typedef {{c: number, r: number}} Cell
 * @typedef {number[][]} Card  Cartón por columnas: card[c][r]; la casilla libre vale 0.
 * @typedef {{name: string, cells: Cell[], points: number}} FigureSettings
 * @typedef {{fig1: FigureSettings, fig2: FigureSettings, full: {points: number},
 *            tiePolicy: "sameBall", claimWindowSec: number, finalWindowSec: number}} RoundSettings
 */

/**
 * Indica si una celda es la casilla libre central.
 * @param {Cell} cell
 */
export function isFreeCell(cell) {
  return cell.c === FREE_CELL.c && cell.r === FREE_CELL.r;
}

/** Las 24 celdas del cartón lleno (sin la casilla libre). @type {ReadonlyArray<Cell>} */
export const FULL_CARD_CELLS = Object.freeze(
  Array.from({ length: CARD_SIZE * CARD_SIZE }, (_, i) => ({ c: Math.floor(i / CARD_SIZE), r: i % CARD_SIZE })).filter(
    (cell) => !isFreeCell(cell),
  ),
);

/**
 * Valida y normaliza la lista de celdas de una figura.
 * Quita la casilla libre (siempre está marcada) y ordena por columna y fila.
 * @param {unknown} cells
 * @param {{min: number, max: number}} limits Cantidad de celdas sin contar la libre.
 * @returns {Cell[] | null}
 */
export function normalizeCells(cells, limits) {
  if (!Array.isArray(cells) || cells.length > CARD_SIZE * CARD_SIZE) return null;
  /** @type {Map<number, Cell>} */
  const seen = new Map();
  for (const raw of cells) {
    if (!raw || typeof raw !== "object") return null;
    const { c, r } = /** @type {{c: unknown, r: unknown}} */ (raw);
    if (!Number.isInteger(c) || !Number.isInteger(r)) return null;
    const ci = /** @type {number} */ (c);
    const ri = /** @type {number} */ (r);
    if (ci < 0 || ci >= CARD_SIZE || ri < 0 || ri >= CARD_SIZE) return null;
    const key = ci * CARD_SIZE + ri;
    if (seen.has(key)) return null;
    seen.set(key, { c: ci, r: ri });
  }
  const list = [...seen.values()].filter((cell) => !isFreeCell(cell)).sort((a, b) => a.c - b.c || a.r - b.r);
  if (list.length < limits.min || list.length > limits.max) return null;
  return list;
}

/** Límites de celdas por figura (§8.1). */
export const PATTERN_CELL_LIMITS = Object.freeze({
  fig1: Object.freeze({ min: 1, max: 4 }),
  fig2: Object.freeze({ min: 1, max: 24 }),
});

/**
 * Configuración por defecto de una ronda: Figura 1 = las 4 esquinas (+ ⭐),
 * Figura 2 = la cruz, Cartón lleno. Porotos 50 / 100 / 300.
 * @returns {RoundSettings}
 */
export function defaultSettings() {
  return {
    fig1: {
      name: "Cuatro esquinas",
      cells: [
        { c: 0, r: 0 },
        { c: 0, r: 4 },
        { c: 4, r: 0 },
        { c: 4, r: 4 },
      ],
      points: DEFAULT_PRIZE_POINTS.fig1,
    },
    fig2: {
      name: "Cruz",
      cells: [0, 1, 3, 4].flatMap((i) => [
        { c: 2, r: i },
        { c: i, r: 2 },
      ]).sort((a, b) => a.c - b.c || a.r - b.r),
      points: DEFAULT_PRIZE_POINTS.fig2,
    },
    full: { points: DEFAULT_PRIZE_POINTS.full },
    tiePolicy: "sameBall",
    claimWindowSec: TIMINGS.claimWindowSec,
    finalWindowSec: TIMINGS.finalWindowSec,
  };
}

/**
 * Valida la configuración que propone el anfitrión. Devuelve la versión
 * normalizada o `null` si algo está fuera de los límites del servidor.
 * @param {unknown} raw
 * @returns {RoundSettings | null}
 */
export function validateSettings(raw) {
  if (!raw || typeof raw !== "object") return null;
  const s = /** @type {Record<string, any>} */ (raw);
  /** @type {Partial<RoundSettings>} */
  const out = {};
  for (const type of /** @type {const} */ (["fig1", "fig2"])) {
    const f = s[type];
    if (!f || typeof f !== "object") return null;
    const name = normalizeName(f.name, PATTERN_NAME_MAX_LENGTH);
    const cells = normalizeCells(f.cells, PATTERN_CELL_LIMITS[type]);
    if (!name || !cells || !isValidPrizePoints(type, f.points)) return null;
    out[type] = { name, cells, points: f.points };
  }
  if (!s.full || !isValidPrizePoints("full", s.full.points)) return null;
  const claimWindowSec = s.claimWindowSec ?? TIMINGS.claimWindowSec;
  const finalWindowSec = s.finalWindowSec ?? TIMINGS.finalWindowSec;
  if (!Number.isInteger(claimWindowSec) || claimWindowSec < 3 || claimWindowSec > 10) return null;
  if (!Number.isInteger(finalWindowSec) || finalWindowSec < 10 || finalWindowSec > 30) return null;
  if ((s.tiePolicy ?? "sameBall") !== "sameBall") return null;
  return {
    fig1: /** @type {FigureSettings} */ (out.fig1),
    fig2: /** @type {FigureSettings} */ (out.fig2),
    full: { points: s.full.points },
    tiePolicy: "sameBall",
    claimWindowSec,
    finalWindowSec,
  };
}

/**
 * Celdas que exige un premio según la configuración congelada de la ronda.
 * @param {RoundSettings} settings
 * @param {"fig1" | "fig2" | "full"} type
 * @returns {ReadonlyArray<Cell>}
 */
export function prizeCells(settings, type) {
  return type === "full" ? FULL_CARD_CELLS : settings[type].cells;
}

/**
 * Porotos de un premio según la configuración congelada.
 * @param {RoundSettings} settings
 * @param {"fig1" | "fig2" | "full"} type
 */
export function prizePoints(settings, type) {
  return settings[type].points;
}

/**
 * Genera un cartón a partir de una fuente de enteros aleatorios inyectada.
 * `nextUint32()` debe devolver enteros uniformes en [0, 2^32). Se usa muestreo
 * por rechazo, sin sesgo de módulo. Con la misma fuente el cartón es idéntico
 * (el servidor la deriva de HMAC-SHA256(semilla, uid), §9.3).
 * @param {() => number} nextUint32
 * @returns {Card}
 */
export function cardFromSource(nextUint32) {
  /** @type {Card} */
  const card = [];
  const limit = Math.floor(0x100000000 / BALLS_PER_COLUMN) * BALLS_PER_COLUMN;
  for (let c = 0; c < CARD_SIZE; c++) {
    /** @type {number[]} */
    const col = [];
    while (col.length < CARD_SIZE) {
      const x = nextUint32();
      if (x >= limit) continue;
      const n = c * BALLS_PER_COLUMN + 1 + (x % BALLS_PER_COLUMN);
      if (!col.includes(n)) col.push(n);
    }
    col[FREE_CELL.r] = c === FREE_CELL.c ? 0 : col[FREE_CELL.r];
    card.push(col);
  }
  return card;
}

/**
 * Indica si un valor tiene la forma de un cartón válido.
 * @param {unknown} card
 * @returns {card is Card}
 */
export function isValidCard(card) {
  if (!Array.isArray(card) || card.length !== CARD_SIZE) return false;
  const all = new Set();
  for (let c = 0; c < CARD_SIZE; c++) {
    const col = card[c];
    if (!Array.isArray(col) || col.length !== CARD_SIZE) return false;
    for (let r = 0; r < CARD_SIZE; r++) {
      const n = col[r];
      if (c === FREE_CELL.c && r === FREE_CELL.r) {
        if (n !== 0) return false;
        continue;
      }
      if (!isValidBall(n) || columnOf(n) !== c || all.has(n)) return false;
      all.add(n);
    }
  }
  return true;
}

/**
 * Bola de completado (anexo X4): cantidad mínima k de bolas cantadas tal que
 * el patrón queda completo con called[0..k-1]. `null` si no está completo.
 * @param {Card} card
 * @param {ReadonlyArray<Cell>} cells
 * @param {ReadonlyArray<number>} called
 * @returns {number | null}
 */
export function completionIndex(card, cells, called) {
  /** @type {Map<number, number>} */
  const position = new Map();
  called.forEach((ball, i) => {
    if (!position.has(ball)) position.set(ball, i + 1);
  });
  let max = 0;
  for (const cell of cells) {
    if (isFreeCell(cell)) continue;
    const k = position.get(card[cell.c][cell.r]);
    if (k === undefined) return null;
    if (k > max) max = k;
  }
  return max;
}

/**
 * Casillas marcadas automáticamente: las cantadas más la libre.
 * @param {Card} card
 * @param {ReadonlyArray<number>} called
 * @returns {boolean[][]} marks[c][r]
 */
export function markedCells(card, called) {
  const set = new Set(called);
  return card.map((col, c) => col.map((n, r) => (c === FREE_CELL.c && r === FREE_CELL.r) || set.has(n)));
}
