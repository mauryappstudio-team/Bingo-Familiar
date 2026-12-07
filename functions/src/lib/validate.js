// @ts-check
/**
 * Validación de entradas de las funciones (sin dependencias externas).
 * Todo lo que no cumple el formato se rechaza con `invalid-argument`.
 */
import { PRIZE_TYPES, isValidRoomCode, normalizeName } from "../../shared/bingo-core.js";
import { AppError } from "./errors.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROOM_ID = /^[A-Za-z0-9_-]{12,32}$/;
const ROUND_KEY = /^r\d{4}$/;
const UID = /^[A-Za-z0-9_-]{1,128}$/;

/** @param {unknown} data @returns {Record<string, unknown>} */
export function obj(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new AppError("invalid-argument", "bad-payload");
  return /** @type {Record<string, unknown>} */ (data);
}

/** @param {unknown} v */
export function name(v) {
  const n = normalizeName(v);
  if (!n) throw new AppError("invalid-argument", "invalid-name");
  return n;
}

/** @param {unknown} v */
export function requestId(v) {
  if (typeof v !== "string" || !UUID_V4.test(v)) throw new AppError("invalid-argument", "invalid-request-id");
  return v;
}

/** @param {unknown} v */
export function roomCode(v) {
  const code = typeof v === "string" ? v.trim().toUpperCase() : v;
  if (!isValidRoomCode(code)) throw new AppError("invalid-argument", "invalid-code");
  return /** @type {string} */ (code);
}

/** @param {unknown} v */
export function roomId(v) {
  if (typeof v !== "string" || !ROOM_ID.test(v)) throw new AppError("invalid-argument", "invalid-room");
  return v;
}

/** @param {unknown} v */
export function roundKey(v) {
  if (typeof v !== "string" || !ROUND_KEY.test(v)) throw new AppError("invalid-argument", "invalid-round");
  return v;
}

/** @param {unknown} v */
export function uid(v) {
  if (typeof v !== "string" || !UID.test(v)) throw new AppError("invalid-argument", "invalid-uid");
  return v;
}

/** @param {unknown} v */
export function count(v) {
  if (!Number.isInteger(v) || /** @type {number} */ (v) < 0 || /** @type {number} */ (v) > 9999) {
    throw new AppError("invalid-argument", "invalid-number");
  }
  return /** @type {number} */ (v);
}

/** @param {unknown} v @returns {number | undefined} */
export function optionalEpoch(v) {
  if (v === undefined || v === null) return undefined;
  return count(v);
}

/** @param {unknown} v @returns {"fig1" | "fig2" | "full"} */
export function prizeType(v) {
  if (typeof v !== "string" || !(/** @type {readonly string[]} */ (PRIZE_TYPES).includes(v))) {
    throw new AppError("invalid-argument", "invalid-prize");
  }
  return /** @type {"fig1" | "fig2" | "full"} */ (v);
}
