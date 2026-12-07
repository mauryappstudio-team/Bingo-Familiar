// @ts-check
import { describe, expect, it } from "vitest";
import {
  FULL_CARD_CELLS,
  cardFromSource,
  completionIndex,
  defaultSettings,
  isValidCard,
  markedCells,
  normalizeCells,
  normalizeName,
  validateSettings,
} from "../../shared/bingo-core.js";

/** Fuente determinista simple para pruebas (LCG). @param {number} seed */
function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
}

describe("normalizeName (§6.3)", () => {
  it("normaliza espacios y quita caracteres invisibles", () => {
    expect(normalizeName("  Tía​   Rosa  ")).toBe("Tía Rosa");
  });
  it("rechaza vacíos, < >, largos y tipos inválidos", () => {
    expect(normalizeName("   ")).toBeNull();
    expect(normalizeName("<img src=x onerror=alert(1)>")).toBeNull();
    expect(normalizeName("x".repeat(17))).toBeNull();
    expect(normalizeName(42)).toBeNull();
  });
  it("cuenta emojis como un carácter", () => {
    expect(normalizeName("🎉".repeat(16))).toBe("🎉".repeat(16));
  });
});

describe("figuras", () => {
  it("quita la casilla libre y ordena", () => {
    expect(normalizeCells([{ c: 4, r: 4 }, { c: 2, r: 2 }, { c: 0, r: 0 }], { min: 1, max: 4 })).toEqual([
      { c: 0, r: 0 },
      { c: 4, r: 4 },
    ]);
  });
  it("rechaza duplicados, fuera de rango y demasiadas celdas", () => {
    expect(normalizeCells([{ c: 0, r: 0 }, { c: 0, r: 0 }], { min: 1, max: 4 })).toBeNull();
    expect(normalizeCells([{ c: 5, r: 0 }], { min: 1, max: 4 })).toBeNull();
    expect(normalizeCells(FULL_CARD_CELLS.slice(0, 5), { min: 1, max: 4 })).toBeNull();
    expect(normalizeCells([{ c: 2, r: 2 }], { min: 1, max: 4 })).toBeNull();
  });
  it("la configuración por defecto es válida y usa 50/100/300", () => {
    const s = validateSettings(defaultSettings());
    expect(s).not.toBeNull();
    expect([s?.fig1.points, s?.fig2.points, s?.full.points]).toEqual([50, 100, 300]);
  });
  it("rechaza porotos fuera de límite y nombres con HTML", () => {
    const s = defaultSettings();
    expect(validateSettings({ ...s, fig1: { ...s.fig1, points: 55 } })).toBeNull();
    expect(validateSettings({ ...s, full: { points: 2000 } })).toBeNull();
    expect(validateSettings({ ...s, fig2: { ...s.fig2, name: "<b>x</b>" } })).toBeNull();
    expect(validateSettings({ ...s, claimWindowSec: 1 })).toBeNull();
  });
});

describe("cartones", () => {
  it("cardFromSource produce cartones válidos y deterministas", () => {
    for (let seed = 1; seed < 200; seed++) {
      const a = cardFromSource(lcg(seed));
      expect(isValidCard(a)).toBe(true);
      expect(cardFromSource(lcg(seed))).toEqual(a);
    }
  });
  it("isValidCard rechaza columnas incorrectas y repetidos", () => {
    const card = cardFromSource(lcg(7));
    const bad = structuredClone(card);
    bad[0][0] = 75;
    expect(isValidCard(bad)).toBe(false);
    const dup = structuredClone(card);
    dup[0][1] = dup[0][0];
    expect(isValidCard(dup)).toBe(false);
    expect(isValidCard(null)).toBe(false);
  });
});

describe("completionIndex (anexo X4)", () => {
  const card = [
    [1, 2, 3, 4, 5],
    [16, 17, 18, 19, 20],
    [31, 32, 0, 34, 35],
    [46, 47, 48, 49, 50],
    [61, 62, 63, 64, 65],
  ];
  const corners = [
    { c: 0, r: 0 },
    { c: 0, r: 4 },
    { c: 4, r: 0 },
    { c: 4, r: 4 },
  ];
  it("U-X4a: completa en la bola 12 aunque después salgan bolas inútiles", () => {
    const called = [1, 70, 71, 5, 72, 73, 61, 74, 75, 60, 59, 65, 58, 57];
    expect(completionIndex(card, corners, called)).toBe(12);
  });
  it("U-X4b: patrón incompleto → null", () => {
    expect(completionIndex(card, corners, [1, 5, 61])).toBeNull();
  });
  it("U-X4c: con la casilla libre, el índice es el de la última celda necesaria", () => {
    expect(completionIndex(card, [{ c: 2, r: 2 }, { c: 2, r: 1 }], [9, 32, 10])).toBe(2);
  });
  it("markedCells marca la libre y las cantadas", () => {
    const m = markedCells(card, [1]);
    expect(m[2][2]).toBe(true);
    expect(m[0][0]).toBe(true);
    expect(m[0][1]).toBe(false);
  });
});
