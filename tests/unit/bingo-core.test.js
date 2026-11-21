// @ts-check
import { describe, expect, it } from "vitest";
import {
  BALLS_PER_COLUMN,
  COLUMNS,
  DEFAULT_PRIZE_POINTS,
  MAX_PLAYERS,
  PRIZE_POINT_LIMITS,
  PRIZE_TYPES,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TIMINGS,
  TOTAL_BALLS,
  ballLabel,
  columnOf,
  isValidBall,
  isValidPrizePoints,
  isValidRoomCode,
  roundKeyOf,
} from "../../shared/bingo-core.js";

describe("constantes aprobadas", () => {
  it("premios iniciales 50 / 100 / 300 porotos", () => {
    expect(DEFAULT_PRIZE_POINTS).toEqual({ fig1: 50, fig2: 100, full: 300 });
  });

  it("los premios por defecto respetan sus propios límites", () => {
    for (const type of PRIZE_TYPES) {
      expect(isValidPrizePoints(type, DEFAULT_PRIZE_POINTS[type])).toBe(true);
    }
  });

  it("máximo de 30 jugadores y códigos de 5 caracteres", () => {
    expect(MAX_PLAYERS).toBe(30);
    expect(ROOM_CODE_LENGTH).toBe(5);
  });

  it("ventanas de reclamación de 5 s y 15 s", () => {
    expect(TIMINGS.claimWindowSec).toBe(5);
    expect(TIMINGS.finalWindowSec).toBe(15);
  });

  it("75 bolas en 5 columnas de 15", () => {
    expect(TOTAL_BALLS).toBe(COLUMNS.length * BALLS_PER_COLUMN);
  });

  it("el alfabeto del código no tiene caracteres confusos ni repetidos", () => {
    for (const ch of ["0", "O", "1", "I", "L"]) expect(ROOM_CODE_ALPHABET).not.toContain(ch);
    expect(new Set(ROOM_CODE_ALPHABET).size).toBe(ROOM_CODE_ALPHABET.length);
  });

  it("las constantes están congeladas", () => {
    expect(Object.isFrozen(DEFAULT_PRIZE_POINTS)).toBe(true);
    expect(Object.isFrozen(PRIZE_POINT_LIMITS.fig1)).toBe(true);
    expect(Object.isFrozen(TIMINGS)).toBe(true);
  });
});

describe("bolas", () => {
  it("columnOf asigna los rangos B-I-N-G-O", () => {
    expect([1, 15, 16, 30, 31, 45, 46, 60, 61, 75].map(columnOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("isValidBall rechaza fuera de rango y no enteros", () => {
    for (const v of [0, 76, -1, 7.5, NaN, "7", null, undefined]) expect(isValidBall(v)).toBe(false);
    expect(isValidBall(1)).toBe(true);
    expect(isValidBall(75)).toBe(true);
  });

  it("columnOf lanza error con bolas inválidas", () => {
    expect(() => columnOf(0)).toThrow(RangeError);
    expect(() => columnOf(76)).toThrow(RangeError);
  });

  it("ballLabel produce etiquetas legibles", () => {
    expect(ballLabel(7)).toBe("B7");
    expect(ballLabel(42)).toBe("N42");
    expect(ballLabel(75)).toBe("O75");
  });
});

describe("claves de ronda", () => {
  it("roundKeyOf rellena a 4 dígitos", () => {
    expect(roundKeyOf(0)).toBe("r0000");
    expect(roundKeyOf(7)).toBe("r0007");
    expect(roundKeyOf(1234)).toBe("r1234");
  });

  it("roundKeyOf rechaza valores inválidos", () => {
    for (const v of [-1, 1.5, 10000, NaN]) expect(() => roundKeyOf(v)).toThrow(RangeError);
  });

  it("las claves ordenan igual como texto que como número", () => {
    const keys = [3, 12, 1, 100].map(roundKeyOf);
    expect([...keys].sort()).toEqual([1, 3, 12, 100].map(roundKeyOf));
  });
});

describe("códigos de sala", () => {
  it("acepta códigos válidos", () => {
    expect(isValidRoomCode("ABCDE")).toBe(true);
    expect(isValidRoomCode("K7M2Q")).toBe(true);
  });

  it("rechaza largo incorrecto, minúsculas, confusos y no texto", () => {
    for (const v of ["ABCD", "ABCDEF", "abcde", "ABCD0", "ABCDI", "ABC E", 12345, null]) {
      expect(isValidRoomCode(v)).toBe(false);
    }
  });
});

describe("porotos de premios", () => {
  it("respeta mínimo, máximo y múltiplos de 10", () => {
    expect(isValidPrizePoints("fig1", 10)).toBe(true);
    expect(isValidPrizePoints("fig1", 200)).toBe(true);
    expect(isValidPrizePoints("fig1", 210)).toBe(false);
    expect(isValidPrizePoints("fig1", 0)).toBe(false);
    expect(isValidPrizePoints("fig2", 55)).toBe(false);
    expect(isValidPrizePoints("full", 40)).toBe(false);
    expect(isValidPrizePoints("full", 1000)).toBe(true);
    expect(isValidPrizePoints("full", "300")).toBe(false);
  });
});
