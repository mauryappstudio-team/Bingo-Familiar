// @ts-check
/**
 * Pruebas de las reglas de Realtime Database (Etapa 1B).
 *
 * Cubre R1–R8 y N1–N23 de la especificación v3 + anexo v3.1, más casos
 * adicionales (N24–N30) para O1/O2 y datos heredados. Se ejecutan contra el
 * emulador de Realtime Database con @firebase/rules-unit-testing.
 *
 * Usuarios de la sala de prueba "room1" (ronda actual r0002):
 *   host  (anfitrión, activo) · alice, bob (activos) · lucas (salió) · rita (removida)
 *   olga  (autenticada, nunca fue miembro)
 */
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const PROJECT_ID = "demo-bingo-reglas";
const DB_HOST = "127.0.0.1";
const DB_PORT = 9000;
const RULES = readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8");

/** @type {import("@firebase/rules-unit-testing").RulesTestEnvironment} */
let env;

const NOW = () => Date.now();
const slot = (tab = "pestana0001", at = NOW() - 1000) => ({ at, tab });

function seedData() {
  return {
    config: { maintenance: false, limits: { maxPlayers: 30 } },
    rooms: {
      room1: {
        meta: { state: "active", hostUid: "host", code: "K7M2Q", schemaVersion: 3 },
        members: {
          host: { name: "Ana", joinedAt: 1 },
          alice: { name: "Alicia", joinedAt: 2 },
          bob: { name: "Bob", joinedAt: 3 },
          lucas: { name: "Lucas", joinedAt: 4 },
          rita: { name: "Rita", joinedAt: 5 },
        },
        presence: { bob: { slots: { s0: { at: 1000, tab: "pestanaBob01" } }, lastSeen: 1000 } },
        live: {
          rev: 7,
          roundId: 2,
          roundKey: "r0002",
          phase: "playing",
          host: { uid: "host", epoch: 1 },
          roster: { host: "active", alice: "active", bob: "active", lucas: "left", rita: "removed" },
          scores: { alice: 50 },
          round: { called: [5, 20], calledCount: 2, prizes: { fig1: { status: "open" } } },
        },
        history: { r0001: { finishedAt: 1 } },
      },
      room2: {
        meta: { state: "pending", hostUid: "alice" },
        live: { roundKey: "r0001", roster: { alice: "active" } },
      },
      // Sala heredada del modelo antiguo (sin meta/state ni live/roster).
      ABCD: { meta: { host: "x", status: "lobby" }, players: { p1: { name: "Antiguo" } } },
    },
    roomPrivate: {
      room1: {
        cards: {
          r0002: { alice: [[1, 2]], bob: [[3, 4]], lucas: [[5, 6]], rita: [[7, 8]] },
          r0001: { alice: [[9, 10]] },
        },
        seeds: { r0002: "semilla-secreta" },
      },
      room2: { cards: { r0001: { alice: [[11, 12]] } } },
    },
    userRooms: { alice: { current: { roomId: "room1", code: "K7M2Q" } }, bob: { current: { roomId: "room1" } } },
    roomCodes: { K7M2Q: { roomId: "room1", state: "active", expiresAt: 99 } },
    rateLimits: { alice: { createRoom: 1 } },
    idempotency: { alice: { createRoom: { "0f8fad5b-d9cb-469f-a165-70867728950e": { state: "done", roomId: "room1" } } } },
    profiles: { alice: { displayName: "Alicia" } },
    users: { alice: { xp: 0 } },
    xpEvents: { alice: { e1: 1 } },
    inventory: { alice: { skin1: true } },
    catalog: { items: { skin1: { name: "Dorado" } } },
    purchases: { alice: { p1: true } },
    publicRooms: { room1: true },
    tournaments: { t1: { name: "Copa" } },
  };
}

/** @param {string | null} uid */
const dbAs = (uid) => (uid ? env.authenticatedContext(uid).database() : env.unauthenticatedContext().database());
/** @param {(db: any) => Promise<any>} fn */
const asAdmin = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.database()));
/** @param {string | null} uid @param {string} path */
const read = (uid, path) => dbAs(uid).ref(path).once("value");
/** @param {string | null} uid @param {string} path @param {unknown} value */
const write = (uid, path, value) => dbAs(uid).ref(path).set(value);
/** @param {string} path @param {unknown} value */
const adminSet = (path, value) => asAdmin((db) => db.ref(path).set(value));

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { host: DB_HOST, port: DB_PORT, rules: RULES },
  });
});

beforeEach(async () => {
  await env.clearDatabase();
  await adminSet("/", seedData());
});

afterAll(async () => {
  await env?.cleanup();
});

// ───────────────────────────── Permitidas ─────────────────────────────
describe("R — operaciones permitidas", () => {
  it("R1: un miembro activo lee meta, members, presence, live e history", async () => {
    for (const p of ["meta", "members", "presence", "live", "history", ""]) {
      await assertSucceeds(read("alice", `rooms/room1/${p}`));
    }
  });

  it("R2: un miembro activo lee su cartón de la ronda actual", async () => {
    const snap = await assertSucceeds(read("alice", "roomPrivate/room1/cards/r0002/alice"));
    expect(snap.val()).toEqual([[1, 2]]);
  });

  it("R3: un miembro activo escribe su ranura de presencia y lastSeen", async () => {
    await assertSucceeds(write("alice", "rooms/room1/presence/alice/slots/s0", slot()));
    await assertSucceeds(write("alice", "rooms/room1/presence/alice/lastSeen", NOW() - 10));
    await assertSucceeds(write("alice", "rooms/room1/presence/alice", { slots: { s1: slot() }, lastSeen: NOW() - 10 }));
  });

  it("R4: un miembro borra su propia ranura (onDisconnect)", async () => {
    await adminSet("rooms/room1/presence/alice", { slots: { s0: slot(), s1: slot("pestana0002") } });
    await assertSucceeds(write("alice", "rooms/room1/presence/alice/slots/s0", null));
    await assertSucceeds(write("alice", "rooms/room1/presence/alice", null));
  });

  it("R5: un usuario lee su propio userRooms/current", async () => {
    await assertSucceeds(read("alice", "userRooms/alice/current"));
  });

  it("R6: un usuario autenticado lee config", async () => {
    await assertSucceeds(read("olga", "config"));
  });

  it("R7: con maintenance=false explícito, el cartón propio sigue legible", async () => {
    await adminSet("config/maintenance", false);
    await assertSucceeds(read("alice", "roomPrivate/room1/cards/r0002/alice"));
  });

  it("R8: escribe y borra sus ranuras s0…s4", async () => {
    for (let i = 0; i <= 4; i++) {
      await assertSucceeds(write("alice", `rooms/room1/presence/alice/slots/s${i}`, slot(`pestana000${i}`)));
    }
    for (let i = 0; i <= 4; i++) {
      await assertSucceeds(write("alice", `rooms/room1/presence/alice/slots/s${i}`, null));
    }
  });
});

// ───────────────────────────── Denegadas ─────────────────────────────
describe("N — operaciones denegadas", () => {
  it("N1: sin autenticación no se lee ni escribe nada", async () => {
    for (const p of ["/", "rooms", "rooms/room1", "rooms/room1/meta", "roomPrivate/room1/cards/r0002/alice", "userRooms/alice/current", "config"]) {
      await assertFails(read(null, p));
    }
    await assertFails(write(null, "rooms/room1/presence/alice/slots/s0", slot()));
    await assertFails(write(null, "sonda", 1));
  });

  it("N2: no miembro, miembro que salió o removido, y sala pending no se leen", async () => {
    await assertFails(read("olga", "rooms/room1"));
    await assertFails(read("lucas", "rooms/room1"));
    await assertFails(read("rita", "rooms/room1"));
    await assertFails(read("alice", "rooms/room2"));
    await assertFails(read("lucas", "rooms/room1/meta"));
  });

  it("N3: no se pueden listar salas (SDK, consultas y REST shallow)", async () => {
    await assertFails(read("alice", "rooms"));
    await assertFails(dbAs("alice").ref("rooms").orderByKey().limitToFirst(1).once("value"));
    await assertFails(dbAs("alice").ref("rooms").orderByChild("meta/state").equalTo("active").once("value"));
    const res = await fetch(`http://${DB_HOST}:${DB_PORT}/rooms.json?ns=${PROJECT_ID}&shallow=true`);
    expect(res.status).toBe(401);
  });

  it("N4: roomCodes no se puede leer ni listar", async () => {
    await assertFails(read("alice", "roomCodes"));
    await assertFails(read("alice", "roomCodes/K7M2Q"));
  });

  it("N5: no se puede leer la carpeta de cartones de una ronda ni sus padres", async () => {
    for (const p of ["roomPrivate", "roomPrivate/room1", "roomPrivate/room1/cards", "roomPrivate/room1/cards/r0002"]) {
      await assertFails(read("alice", p));
    }
  });

  it("N6: no se puede leer el cartón de otro jugador (ni siquiera el anfitrión)", async () => {
    await assertFails(read("alice", "roomPrivate/room1/cards/r0002/bob"));
    await assertFails(read("host", "roomPrivate/room1/cards/r0002/alice"));
  });

  it("N7: no se puede leer el cartón propio de una ronda anterior", async () => {
    await assertFails(read("alice", "roomPrivate/room1/cards/r0001/alice"));
  });

  it("N8: las semillas no son legibles", async () => {
    await assertFails(read("alice", "roomPrivate/room1/seeds"));
    await assertFails(read("host", "roomPrivate/room1/seeds/r0002"));
  });

  it("N9: nadie (ni el anfitrión) modifica roles, membresía, porotos, bolas, premios, cartones ni metadatos", async () => {
    const targets = [
      ["rooms/room1/meta/hostUid", "alice"],
      ["rooms/room1/meta/state", "active"],
      ["rooms/room1/members/alice/name", "Nuevo"],
      ["rooms/room1/members/olga", { name: "Intrusa" }],
      ["rooms/room1/live/roster/alice", "active"],
      ["rooms/room1/live/roster/olga", "active"],
      ["rooms/room1/live/host", { uid: "alice", epoch: 2 }],
      ["rooms/room1/live/scores/alice", 99999],
      ["rooms/room1/live/round/called", [1, 2, 3]],
      ["rooms/room1/live/round/prizes/fig1", { status: "closed" }],
      ["rooms/room1/live/phase", "finished"],
      ["rooms/room1/history/r0002", { x: 1 }],
      ["roomPrivate/room1/cards/r0002/alice", [[1, 1]]],
      ["userRooms/alice/current", { roomId: "room9" }],
      ["roomCodes/ZZZZZ", { roomId: "room1" }],
      ["rateLimits/alice/createRoom", 0],
      ["config/maintenance", false],
    ];
    for (const uid of ["alice", "host"]) {
      for (const [path, value] of targets) {
        await assertFails(write(uid, /** @type {string} */ (path), value));
      }
    }
  });

  it("N10: no se escribe la presencia de otro jugador", async () => {
    await assertFails(write("alice", "rooms/room1/presence/bob/slots/s1", slot()));
    await assertFails(write("alice", "rooms/room1/presence/bob", null));
    await assertFails(write("host", "rooms/room1/presence/bob/lastSeen", NOW() - 10));
  });

  it("N11: no miembros, miembros que salieron o removidos no escriben presencia", async () => {
    await assertFails(write("olga", "rooms/room1/presence/olga/slots/s0", slot()));
    await assertFails(write("lucas", "rooms/room1/presence/lucas/slots/s0", slot()));
    await assertFails(write("rita", "rooms/room1/presence/rita/slots/s0", slot()));
    await assertFails(write("alice", "rooms/room2/presence/alice/slots/s0", slot()));
  });

  it("N12: las rutas reservadas para el futuro están cerradas", async () => {
    for (const ns of ["profiles", "users", "xpEvents", "inventory", "catalog", "purchases", "publicRooms", "tournaments", "idempotency"]) {
      await assertFails(read("alice", ns));
      await assertFails(read("alice", `${ns}/alice`));
      await assertFails(write("alice", `${ns}/alice`, { x: 1 }));
    }
  });

  it("N14: en mantenimiento se deniegan la lectura de la sala y la presencia", async () => {
    await adminSet("config/maintenance", true);
    await assertFails(read("alice", "rooms/room1"));
    await assertFails(write("alice", "rooms/room1/presence/alice/slots/s0", slot()));
  });

  it("N16: en mantenimiento no se lee el cartón propio", async () => {
    await adminSet("config/maintenance", true);
    await assertFails(read("alice", "roomPrivate/room1/cards/r0002/alice"));
  });

  it("N18: sala pending → el cartón propio no es legible", async () => {
    await assertFails(read("alice", "roomPrivate/room2/cards/r0001/alice"));
  });

  it("N19: ranuras fuera de s0…s4 se rechazan", async () => {
    for (const s of ["s5", "s10", "abc", "S0", "s-1", "s01"]) {
      await assertFails(write("alice", `rooms/room1/presence/alice/slots/${s}`, slot()));
    }
  });

  it("N20: ranura sin tab, con tab corto o con caracteres inválidos", async () => {
    const p = "rooms/room1/presence/alice/slots/s0";
    await assertFails(write("alice", p, { at: NOW() - 10 }));
    await assertFails(write("alice", p, { at: NOW() - 10, tab: "abc" }));
    await assertFails(write("alice", p, { at: NOW() - 10, tab: "<script>x</script>" }));
    await assertFails(write("alice", p, { at: NOW() - 10, tab: "a".repeat(25) }));
    await assertFails(write("alice", p, { at: NOW() - 10, tab: 12345678 }));
  });

  it("N21: la ruta antigua connections/ de la v3 se rechaza", async () => {
    await assertFails(write("alice", "rooms/room1/presence/alice/connections/abc1234567", { at: NOW() - 10 }));
  });

  it("N22: at futuro, campos extra en la ranura o en la presencia, lastSeen futuro", async () => {
    const p = "rooms/room1/presence/alice";
    await assertFails(write("alice", `${p}/slots/s0`, slot("pestana0001", NOW() + 3_600_000)));
    await assertFails(write("alice", `${p}/slots/s0`, { ...slot(), admin: true }));
    await assertFails(write("alice", `${p}/slots/s0/extra`, "x"));
    await assertFails(write("alice", `${p}/lastSeen`, NOW() + 3_600_000));
    await assertFails(write("alice", `${p}/rol`, "host"));
    await assertFails(write("alice", `${p}/online`, true));
  });

  it("N23: idempotency/ no se lee ni se escribe", async () => {
    await assertFails(read("alice", "idempotency/alice"));
    await assertFails(read("alice", "idempotency/alice/createRoom/0f8fad5b-d9cb-469f-a165-70867728950e"));
    await assertFails(write("alice", "idempotency/alice/createRoom/x", { state: "done" }));
  });
});

// ─────────────────── Casos adicionales (O1, O2, herencia) ───────────────────
describe("N — casos adicionales", () => {
  it("N24 (O2): roster manda; un registro en members no da acceso si roster no es 'active'", async () => {
    await adminSet("rooms/room1/members/olga", { name: "Olga" });
    await assertFails(read("olga", "rooms/room1"));
    await adminSet("rooms/room1/live/roster/olga", "pending");
    await assertFails(read("olga", "rooms/room1"));
    await adminSet("rooms/room1/live/roster/olga", true);
    await assertFails(read("olga", "rooms/room1"));
  });

  it("N25: valores primitivos en presence o slots se rechazan", async () => {
    await assertFails(write("alice", "rooms/room1/presence/alice", "en línea"));
    await assertFails(write("alice", "rooms/room1/presence/alice", true));
    await assertFails(write("alice", "rooms/room1/presence/alice/slots", "x"));
    await assertFails(write("alice", "rooms/room1/presence/alice/slots/s0", 123));
  });

  it("N26: un removido no lee su cartón de la ronda actual", async () => {
    await assertFails(read("rita", "roomPrivate/room1/cards/r0002/rita"));
    await assertFails(read("lucas", "roomPrivate/room1/cards/r0002/lucas"));
  });

  it("N27: las salas heredadas del modelo antiguo no son legibles", async () => {
    await assertFails(read("alice", "rooms/ABCD"));
    await assertFails(read("alice", "rooms/ABCD/players"));
  });

  it("N28: sin cartón de la ronda actual en la clave pedida (roundKey manipulada)", async () => {
    await assertFails(read("alice", "roomPrivate/room1/cards/r2/alice"));
    await assertFails(read("alice", "roomPrivate/room1/cards/2/alice"));
  });

  it("N29: un usuario no lee userRooms de otro ni la raíz de userRooms", async () => {
    await assertFails(read("bob", "userRooms/alice/current"));
    await assertFails(read("alice", "userRooms"));
    await assertFails(read("alice", "userRooms/alice"));
  });

  it("N30: un miembro no puede escribir presencia en otra sala donde no es miembro", async () => {
    await assertFails(write("bob", "rooms/room2/presence/bob/slots/s0", slot()));
  });
});

// ─────────────── Revocación de listeners abiertos (N13, N17) ───────────────
/**
 * Abre un listener y devuelve una promesa que resuelve con "cancelado" si el
 * servidor lo cancela, o "sigue-activo" si no ocurre dentro del plazo.
 * @param {any} ref
 * @param {() => Promise<void>} trigger
 */
async function listenerOutcomeAfter(ref, trigger, timeoutMs = 4000) {
  let first = true;
  /** @type {(v: string) => void} */
  let resolve = () => {};
  const outcome = new Promise((r) => (resolve = r));
  /** @type {Array<unknown>} */
  const valuesAfterTrigger = [];
  let triggered = false;
  await new Promise((ready, fail) => {
    ref.on(
      "value",
      (/** @type {any} */ snap) => {
        if (first) {
          first = false;
          ready(undefined);
        } else if (triggered) valuesAfterTrigger.push(snap.val());
      },
      (/** @type {Error} */ err) => {
        if (first) fail(err);
        else resolve(`cancelado: ${err.message}`);
      },
    );
  });
  triggered = true;
  await trigger();
  const timer = setTimeout(() => resolve("sigue-activo"), timeoutMs);
  const result = await outcome;
  clearTimeout(timer);
  ref.off();
  return { result, valuesAfterTrigger };
}

describe("N13 / N17 — revocación de listeners ya abiertos", () => {
  it("N13: al pasar a 'removed', se cancelan los listeners de la sala y del cartón", async () => {
    const db = dbAs("alice");
    const room = await listenerOutcomeAfter(db.ref("rooms/room1"), () => adminSet("rooms/room1/live/roster/alice", "removed"));
    expect(room.result).toMatch(/^cancelado/);

    await adminSet("rooms/room1/live/roster/alice", "active");
    const card = await listenerOutcomeAfter(dbAs("alice").ref("roomPrivate/room1/cards/r0002/alice"), () =>
      adminSet("rooms/room1/live/roster/alice", "removed"),
    );
    expect(card.result).toMatch(/^cancelado/);
  });

  it("N13b: tras la revocación no llegan datos nuevos al removido", async () => {
    const db = dbAs("bob");
    const room = await listenerOutcomeAfter(db.ref("rooms/room1"), async () => {
      await adminSet("rooms/room1/live/roster/bob", "removed");
      await adminSet("rooms/room1/live/round/calledCount", 3);
    });
    expect(room.result).toMatch(/^cancelado/);
    for (const v of room.valuesAfterTrigger) {
      expect(/** @type {any} */ (v)?.live?.round?.calledCount).not.toBe(3);
    }
  });

  it("N17: al activar mantenimiento, se cancela el listener del cartón propio", async () => {
    const card = await listenerOutcomeAfter(dbAs("alice").ref("roomPrivate/room1/cards/r0002/alice"), () =>
      adminSet("config/maintenance", true),
    );
    expect(card.result).toMatch(/^cancelado/);
  });

  it("N17b: al cambiar de ronda, se cancela el listener del cartón de la ronda anterior", async () => {
    const card = await listenerOutcomeAfter(dbAs("alice").ref("roomPrivate/room1/cards/r0002/alice"), () =>
      adminSet("rooms/room1/live/roundKey", "r0003"),
    );
    expect(card.result).toMatch(/^cancelado/);
  });
});
