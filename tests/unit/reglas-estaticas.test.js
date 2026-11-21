// @ts-check
/**
 * N15 — Prueba estática de las reglas de Realtime Database.
 *
 * En RTDB, un `.read`/`.write` concedido en un nodo se hereda a TODOS sus
 * hijos y no puede quitarse más abajo. Esta prueba recorre el JSON de reglas
 * y exige que los permisos existan solo en la lista cerrada de rutas
 * autorizadas. Cualquier permiso nuevo en una ruta superior hace fallar CI.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const rules = JSON.parse(readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8")).rules;

/** Rutas (con variables $) donde se permite conceder lectura o escritura. */
const ALLOWED = {
  ".read": new Set(["rooms/$roomId", "roomPrivate/$roomId/cards/$roundKey/$uid", "userRooms/$uid/current", "config"]),
  ".write": new Set(["rooms/$roomId/presence/$uid"]),
};

/**
 * @param {any} node
 * @param {string[]} path
 * @param {Array<{kind: string, path: string, value: unknown}>} out
 */
function collect(node, path, out) {
  if (!node || typeof node !== "object") return out;
  for (const [key, value] of Object.entries(node)) {
    if (key === ".read" || key === ".write") out.push({ kind: key, path: path.join("/"), value });
    else if (!key.startsWith(".")) collect(value, [...path, key], out);
  }
  return out;
}

const grants = collect(rules, [], []);

describe("N15 — permisos solo en rutas autorizadas", () => {
  it("la raíz niega lectura y escritura", () => {
    expect(rules[".read"]).toBe(false);
    expect(rules[".write"]).toBe(false);
  });

  it("no hay permisos fuera de la lista cerrada", () => {
    for (const g of grants) {
      if (g.path === "") continue; // raíz, verificada arriba
      expect(ALLOWED[/** @type {".read" | ".write"} */ (g.kind)].has(g.path), `${g.kind} no autorizado en "${g.path}"`).toBe(true);
    }
  });

  it("ningún permiso es un 'true' literal (siempre exige autenticación)", () => {
    for (const g of grants) {
      if (g.path === "") continue;
      expect(typeof g.value, `${g.kind} en ${g.path}`).toBe("string");
      expect(String(g.value)).toContain("auth != null");
    }
  });

  it("no hay permisos en las rutas superiores sensibles", () => {
    const sensitive = ["rooms", "roomPrivate", "roomPrivate/$roomId", "roomPrivate/$roomId/cards", "roomPrivate/$roomId/cards/$roundKey", "userRooms", "userRooms/$uid", "roomCodes"];
    for (const g of grants) expect(sensitive).not.toContain(g.path);
  });

  it("las lecturas de sala y cartón dependen de roster, estado de la sala y mantenimiento (O2, X1)", () => {
    const room = rules.rooms.$roomId[".read"];
    const card = rules.roomPrivate.$roomId.cards.$roundKey.$uid[".read"];
    for (const expr of [room, card]) {
      expect(expr).toContain("live/roster");
      expect(expr).toContain("meta/state");
      expect(expr).toContain("config/maintenance");
      expect(expr).not.toContain("members");
    }
    expect(card).toContain("live/roundKey");
    expect(card).toContain("auth.uid === $uid");
  });

  it("la presencia solo admite ranuras s0…s4 y bloquea campos extra (X2)", () => {
    const presence = rules.rooms.$roomId.presence.$uid;
    expect(presence.slots.$slot[".validate"]).toContain("/^s[0-4]$/");
    expect(presence.slots.$slot.$other[".validate"]).toBe(false);
    expect(presence.$other[".validate"]).toBe(false);
  });

  it("las rutas reservadas no tienen reglas (quedan denegadas)", () => {
    for (const ns of ["profiles", "users", "xpEvents", "inventory", "catalog", "purchases", "publicRooms", "tournaments", "idempotency", "rateLimits", "seeds"]) {
      expect(rules[ns], ns).toBeUndefined();
    }
    expect(rules.roomPrivate.$roomId.seeds).toBeUndefined();
  });
});
