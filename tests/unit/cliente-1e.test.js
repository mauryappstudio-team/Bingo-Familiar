// @ts-check
/**
 * Entrega 1E (cliente real) y limpieza de salas: piezas puras probadas en Node.
 *
 * C1  api.js: protocolo de callables, token en la cabecera y mensajes en español.
 * C2  api.js: reintenta solo errores transitorios y con los MISMOS datos (idempotencia).
 * C3  api.js: uuidv4 válido para el servidor sin crypto.randomUUID (http en red local).
 * C4  Presencia: elección de ranura, ranuras vencidas y anfitrión ausente (O1).
 * C5  Limpieza: borra salas vencidas con sus datos privados y punteros; respeta las renovadas.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createMemoryDb } from "../../functions/src/adapters/memory-db.js";
import { cleanupExpiredRooms } from "../../functions/src/cleanup.js";
import { HANDLERS as H } from "../../functions/src/handlers.js";
import { newSeed } from "../../functions/src/lib/cards.js";
import { ROOM_TTL_MS } from "../../functions/src/lib/room.js";
import { ApiError, createApi, uuidv4 } from "../../public/js/api.js";
import { SLOTS, hostOnline, newTabId, pickSlot, staleSlots } from "../../public/js/presence-view.js";

/**
 * fetch simulado que responde en orden.
 * @param {Array<{status: number, body: any} | "network">} replies
 */
function fakeFetch(replies) {
  /** @type {Array<{url: string, init: any}>} */
  const calls = [];
  const impl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    calls.push({ url, init });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r === "network") throw new TypeError("Failed to fetch");
    return /** @type {any} */ ({ ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body });
  };
  return { impl, calls };
}

const URL_FN = "http://127.0.0.1:5001/demo-bingo-familiar/us-central1";

describe("C1-C3 api.js", () => {
  it("C1: envía {data} con el token y devuelve result", async () => {
    const f = fakeFetch([{ status: 200, body: { result: { roomId: "r", code: "ABCDE" } } }]);
    const api = createApi({ functionsUrl: URL_FN, getToken: async () => "tok", fetchImpl: /** @type {any} */ (f.impl) });
    expect(await api.joinRoom("ABCDE", "Ana")).toEqual({ roomId: "r", code: "ABCDE" });
    expect(f.calls[0].url).toBe(`${URL_FN}/joinRoom`);
    expect(f.calls[0].init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(f.calls[0].init.body)).toEqual({ data: { code: "ABCDE", name: "Ana" } });
  });

  it("C1: traduce la razón del servidor a un mensaje en español sin reintentar", async () => {
    const f = fakeFetch([{ status: 404, body: { error: { status: "NOT_FOUND", message: "room-not-found", details: { reason: "room-not-found" } } } }]);
    const api = createApi({ functionsUrl: URL_FN, getToken: async () => "t", fetchImpl: /** @type {any} */ (f.impl) });
    const err = await api.joinRoom("ZZZZZ").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("not-found");
    expect(err.message).toMatch(/No encontramos esa sala/);
    expect(f.calls).toHaveLength(1);
  });

  it("C2: reintenta red caída y 'in-progress' con el mismo requestId", async () => {
    const f = fakeFetch([
      "network",
      { status: 409, body: { error: { status: "ABORTED", details: { reason: "in-progress", retryAfterMs: 1 } } } },
      { status: 200, body: { result: { roomId: "x", code: "ABCDE" } } },
    ]);
    const api = createApi({ functionsUrl: URL_FN, getToken: async () => "t", fetchImpl: /** @type {any} */ (f.impl) });
    await api.createRoom("Ana");
    expect(f.calls).toHaveLength(3);
    const ids = f.calls.map((c) => JSON.parse(c.init.body).data.requestId);
    expect(new Set(ids).size).toBe(1);
  });

  it("C2: no reintenta errores de negocio (permiso, figura incompleta) y callNumber nunca reintenta", async () => {
    const f = fakeFetch([{ status: 403, body: { error: { status: "PERMISSION_DENIED", details: { reason: "not-host" } } } }]);
    const api = createApi({ functionsUrl: URL_FN, getToken: async () => "t", fetchImpl: /** @type {any} */ (f.impl) });
    await expect(api.newRound("roomroomroom", 0, 1)).rejects.toMatchObject({ reason: "not-host" });
    expect(f.calls).toHaveLength(1);
    const g = fakeFetch(["network", { status: 200, body: { result: {} } }]);
    const api2 = createApi({ functionsUrl: URL_FN, getToken: async () => "t", fetchImpl: /** @type {any} */ (g.impl) });
    await expect(api2.callNumber("roomroomroom", 3, 1)).rejects.toMatchObject({ code: "network" });
    expect(g.calls).toHaveLength(1);
  });

  it("C3: uuidv4 cumple el formato que valida el servidor", () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const set = new Set();
    for (let i = 0; i < 200; i++) {
      const id = uuidv4();
      expect(id).toMatch(re);
      set.add(id);
    }
    expect(set.size).toBe(200);
  });
});

describe("C4 presencia", () => {
  const now = 1_000_000;
  it("newTabId cumple la regla [A-Za-z0-9_-]{8,24}", () => {
    for (let i = 0; i < 50; i++) expect(newTabId()).toMatch(/^[A-Za-z0-9_-]{8,24}$/);
  });

  it("pickSlot: reutiliza la propia, luego libre o vencida, y nunca sale de s0…s4", () => {
    expect(pickSlot(null, "tabA", now)).toBe("s0");
    expect(pickSlot({ s0: { at: now - 1000, tab: "otra" } }, "tabA", now)).toBe("s1");
    expect(pickSlot({ s0: { at: now - 1000, tab: "otra" }, s3: { at: now, tab: "tabA" } }, "tabA", now)).toBe("s3");
    expect(pickSlot({ s0: { at: now - 80_000, tab: "vieja" } }, "tabA", now)).toBe("s0");
    const full = Object.fromEntries(SLOTS.map((k, i) => [k, { at: now - 1000 * (5 - i), tab: `t${i}` }]));
    expect(pickSlot(full, "tabA", now)).toBe("s0");
  });

  it("staleSlots: solo ranuras vencidas que no son la propia", () => {
    const slots = { s0: { at: now - 80_000, tab: "x" }, s1: { at: now - 1000, tab: "y" }, s2: { at: now - 90_000, tab: "z" } };
    expect(staleSlots(slots, "s2", now)).toEqual(["s0"]);
  });

  it("hostOnline: ranura vigente o lastSeen < 90 s; con 0 solo cuentan ranuras", () => {
    expect(hostOnline({ h: { slots: { s0: { at: now - 10_000 } } } }, "h", now)).toBe(true);
    expect(hostOnline({ h: { slots: { s0: { at: now - 80_000 } }, lastSeen: now - 80_000 } }, "h", now)).toBe(true);
    expect(hostOnline({ h: { slots: { s0: { at: now - 80_000 } }, lastSeen: now - 80_000 } }, "h", now, 0)).toBe(false);
    expect(hostOnline({ h: { lastSeen: now - 95_000 } }, "h", now)).toBe(false);
    expect(hostOnline({}, "h", now)).toBe(false);
  });
});

describe("C5 limpieza de salas vencidas", () => {
  function setup() {
    const db = createMemoryDb();
    const clock = { t: 1_800_000_000_000 };
    let n = 0;
    let c = 0;
    /** @type {import("../../functions/src/lib/room.js").Deps} */
    const deps = {
      db,
      now: () => clock.t,
      rng: () => 0.5,
      newId: () => `id${String(++n).padStart(12, "0")}`,
      newCode: () => ["AAAAA", "BBBBB", "CCCCC", "DDDDD"][c++ % 4],
      newSeed,
      engine: { minCallIntervalMs: 0 },
      limits: { createPerHour: 100, joinPer10Min: 1000 },
    };
    return { db, clock, deps };
  }

  it("borra sala, cartones, semillas, código y puntero; deja intacta la sala renovada", async () => {
    const { db, clock, deps } = setup();
    const a = await H.createRoom(deps, "uA", { requestId: randomUUID(), name: "Ana" });
    await H.joinRoom(deps, "uB", { code: a.code, name: "Beto" });
    await H.newRound(deps, "uA", { roomId: a.roomId, expectedRoundId: 0 });
    const b = await H.createRoom(deps, "uC", { requestId: randomUUID(), name: "Coni" });
    expect(db.dump().roomPrivate[a.roomId]).toBeTruthy();

    // La sala B se renueva con una ronda nueva justo antes de que venza su código.
    clock.t += ROOM_TTL_MS - 1000;
    await H.newRound(deps, "uC", { roomId: b.roomId, expectedRoundId: 0 });
    clock.t += 2000;

    const r = await cleanupExpiredRooms(deps, 10);
    expect(r.deleted).toEqual([a.code]);
    expect(r.renewed).toEqual([b.code]);
    const d = db.dump();
    expect(d.rooms[a.roomId]).toBeUndefined();
    expect(d.roomPrivate[a.roomId]).toBeUndefined();
    expect(d.roomCodes[a.code]).toBeUndefined();
    expect(d.userRooms?.uA).toBeUndefined();
    expect(d.userRooms?.uB).toBeUndefined();
    expect(d.rooms[b.roomId].meta.state).toBe("active");
    expect(d.roomCodes[b.code].expiresAt).toBe(d.rooms[b.roomId].meta.expiresAt);
    expect(d.userRooms.uC.current.roomId).toBe(b.roomId);
    // Unirse a la sala borrada responde "no encontrada".
    await expect(H.joinRoom(deps, "uB", { code: a.code })).rejects.toMatchObject({ reason: "room-not-found" });
  });

  it("createRoom ejecuta la limpieza de forma oportunista y respeta el tope", async () => {
    const { db, clock, deps } = setup();
    const a = await H.createRoom(deps, "uA", { requestId: randomUUID(), name: "Ana" });
    clock.t += ROOM_TTL_MS + 1;
    await H.createRoom(deps, "uZ", { requestId: randomUUID(), name: "Zoe" });
    expect(db.dump().rooms[a.roomId]).toBeUndefined();
    const none = await cleanupExpiredRooms(deps, 0);
    expect(none).toEqual({ deleted: [], renewed: [] });
  });
});
