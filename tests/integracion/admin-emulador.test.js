// @ts-check
/**
 * Integración: las funciones del juego con el Admin SDK REAL contra el emulador
 * de Realtime Database (proyecto demo), y las reglas vistas desde los clientes.
 *
 * Requiere el emulador de Database en 127.0.0.1:9000 y `npm ci --prefix functions`.
 * Ejecutar con `npm run test:integracion` (dentro de `firebase emulators:exec`).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdminDb } from "../../functions/src/adapters/admin-db.js";
import { cleanupExpiredRooms } from "../../functions/src/cleanup.js";
import { HANDLERS as H } from "../../functions/src/handlers.js";
import { newSeed } from "../../functions/src/lib/cards.js";
import { ROOM_TTL_MS, defaultDeps } from "../../functions/src/lib/room.js";
import { completionIndex, prizeCells } from "../../shared/bingo-core.js";
import { normalizeLive } from "../../shared/bingo-engine.js";

const PROJECT = "demo-bingo-familiar";
process.env.FIREBASE_DATABASE_EMULATOR_HOST ??= "127.0.0.1:9000";
const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { initializeApp, deleteApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");

/** @type {any} */ let app;
/** @type {import("../../functions/src/lib/room.js").Deps} */ let deps;
/** @type {import("@firebase/rules-unit-testing").RulesTestEnvironment} */ let env;

beforeAll(async () => {
  app = initializeApp({ projectId: PROJECT, databaseURL: `http://127.0.0.1:9000?ns=${PROJECT}` /* mismo espacio que rules-unit-testing */ }, "integracion");
  deps = { ...defaultDeps(), db: createAdminDb(getDatabase(app)), newSeed, engine: { minCallIntervalMs: 0 } };
  const [host, port] = /** @type {string} */ (process.env.FIREBASE_DATABASE_EMULATOR_HOST).split(":");
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    database: { host, port: Number(port), rules: readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8") },
  });
  await env.clearDatabase();
});
afterAll(async () => {
  await env?.cleanup();
  if (app) await deleteApp(app);
});

describe("Admin SDK + emulador", () => {
  it("ronda completa: crear, unirse, repartir, cantar, ganar; reglas protegen cartones y estado", async () => {
    const { roomId, code } = await H.createRoom(deps, "h", { requestId: randomUUID(), name: "Anfitrión" });
    await Promise.all(["a", "b", "c"].map((u) => H.joinRoom(deps, u, { code, name: `Jugador ${u}` })));
    // Doble toque de nueva ronda con transacciones reales.
    await Promise.allSettled([1, 2].map(() => H.newRound(deps, "h", { roomId, expectedRoundId: 0 })));
    let live = normalizeLive(await deps.db.get(`rooms/${roomId}/live`));
    expect(live?.phase).toBe("playing");
    expect(live?.roundKey).toBe("r0001");

    const card = await deps.db.get(`roomPrivate/${roomId}/cards/r0001/a`);
    for (let i = 0; i < 75; i++) {
      live = normalizeLive(await deps.db.get(`rooms/${roomId}/live`));
      if (completionIndex(card, prizeCells(/** @type {any} */ (live).round.settings, "fig1"), live?.round?.called ?? []) !== null) break;
      await H.callNumber(deps, "h", { roomId, expectedCount: live?.round?.calledCount });
    }
    // Reclamos concurrentes reales sobre la misma transacción.
    const res = await Promise.allSettled(Array.from({ length: 10 }, () => H.claimPrize(deps, "a", { roomId, roundKey: "r0001", type: "fig1" })));
    expect(res.some((r) => r.status === "fulfilled")).toBe(true);
    live = normalizeLive(await deps.db.get(`rooms/${roomId}/live`));
    expect(live?.scores.a).toBe(50);

    // Reglas (clientes): leen su sala y su cartón; no el ajeno, ni semillas, ni escriben live.
    const a = env.authenticatedContext("a").database();
    await assertSucceeds(a.ref(`rooms/${roomId}/live`).get());
    await assertSucceeds(a.ref(`roomPrivate/${roomId}/cards/r0001/a`).get());
    await assertFails(a.ref(`roomPrivate/${roomId}/cards/r0001/b`).get());
    await assertFails(a.ref(`roomPrivate/${roomId}/seeds/r0001`).get());
    await assertFails(a.ref(`rooms/${roomId}/live/scores/a`).set(99999));
    const stranger = env.authenticatedContext("intruso").database();
    await assertFails(stranger.ref(`rooms/${roomId}/live`).get());
    await assertFails(stranger.ref(`roomCodes/${code}`).get());
  }, 60000);

  it("limpieza de salas vencidas con consulta indexada real (orderByChild expiresAt)", async () => {
    const { roomId, code } = await H.createRoom(deps, "lim", { requestId: randomUUID(), name: "Limpieza" });
    await H.newRound(deps, "lim", { roomId, expectedRoundId: 0 });
    // Reloj adelantado: la sala venció hace 1 ms.
    const later = { ...deps, now: () => Date.now() + ROOM_TTL_MS + 60_000 };
    const r = await cleanupExpiredRooms(later, 50);
    expect(r.deleted).toContain(code);
    expect(await deps.db.get(`rooms/${roomId}`)).toBeNull();
    expect(await deps.db.get(`roomPrivate/${roomId}`)).toBeNull();
    expect(await deps.db.get(`roomCodes/${code}`)).toBeNull();
    expect(await deps.db.get("userRooms/lim/current")).toBeNull();
  }, 60000);
});
