// @ts-check
/**
 * Pruebas de las Cloud Functions con una base en memoria (sin emulador):
 * mismas funciones que se exponen como callables, reloj inyectado y
 * llamadas concurrentes reales (Promise.all) sobre transacciones atómicas.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createMemoryDb } from "../../functions/src/adapters/memory-db.js";
import { HANDLERS as H } from "../../functions/src/handlers.js";
import { deriveCard, hmacStream, newSeed } from "../../functions/src/lib/cards.js";
import { completionIndex, isValidCard, prizeCells } from "../../shared/bingo-core.js";
import { historyRecord, normalizeLive, scoreInvariantHolds } from "../../shared/bingo-engine.js";

/** @param {{firstPassNull?: boolean, maxPlayers?: number}} [opts] */
function setup(opts = {}) {
  const db = createMemoryDb({ firstPassNull: opts.firstPassNull });
  const clock = { t: 1_800_000_000_000 };
  let n = 0;
  let codeN = 0;
  /** @type {import("../../functions/src/lib/room.js").Deps} */
  const deps = {
    db,
    now: () => clock.t,
    rng: (() => {
      let x = 12345;
      return () => (x = (x * 9301 + 49297) % 233280) / 233280;
    })(),
    newId: () => `id${String(++n).padStart(12, "0")}`,
    newCode: () => ["ABCDE", "ABCDE", "FGHJK", "MNPQR", "STUVW"][codeN++ % 5],
    newSeed,
    engine: { maxPlayers: opts.maxPlayers ?? 30 },
    limits: { createPerHour: 100, joinPer10Min: 1000 },
  };
  return { db, clock, deps };
}

/** @param {any} p */
async function rejects(p) {
  try {
    await p;
  } catch (e) {
    return /** @type {any} */ (e);
  }
  throw new Error("se esperaba un error");
}

/** Sala con anfitrión y jugadores, en `playing`. */
async function playingRoom(players = ["a", "b"], opts = {}) {
  const env = setup(opts);
  const { deps } = env;
  const { roomId, code } = await H.createRoom(deps, "h", { requestId: randomUUID(), name: "Anfitrión" });
  for (const p of players) await H.joinRoom(deps, p, { code, name: `Jugador ${p}` });
  await H.newRound(deps, "h", { roomId, expectedRoundId: 0 });
  return { ...env, roomId, code };
}

/** @param {any} env */
async function live(env) {
  return /** @type {import("../../shared/bingo-engine.js").Live} */ (normalizeLive(await env.db.get(`rooms/${env.roomId}/live`)));
}

/** @param {any} env @param {string} uid */
async function cardOf(env, uid) {
  const l = await live(env);
  return env.db.get(`roomPrivate/${env.roomId}/cards/${l.roundKey}/${uid}`);
}

/** Canta bolas (avanzando el reloj) hasta que `uid` complete el premio. */
async function callUntilComplete(/** @type {any} */ env, /** @type {string} */ uid, /** @type {"fig1"|"fig2"|"full"} */ type) {
  const card = await cardOf(env, uid);
  for (;;) {
    const l = await live(env);
    if (completionIndex(card, prizeCells(/** @type {any} */ (l.round).settings, type), l.round?.called ?? []) !== null) return l;
    env.clock.t += 2000;
    await H.callNumber(env.deps, "h", { roomId: env.roomId, expectedCount: l.round?.calledCount });
  }
}

describe("cartones deterministas (§9.3)", () => {
  it("misma semilla y uid → mismo cartón; uid distinto → otro cartón", () => {
    const seed = newSeed();
    expect(deriveCard(seed, "a")).toEqual(deriveCard(seed, "a"));
    expect(deriveCard(seed, "a")).not.toEqual(deriveCard(seed, "b"));
    expect(isValidCard(deriveCard(seed, "a"))).toBe(true);
  });
  it("el flujo HMAC es reproducible", () => {
    const s = newSeed();
    const a = hmacStream(s, "x");
    const b = hmacStream(s, "x");
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
  });
});

describe("createRoom (1C, X5, O4)", () => {
  it("crea sala activa con código de 5 caracteres y puntero de reconexión", async () => {
    const { deps, db } = setup();
    const res = await H.createRoom(deps, "h", { requestId: randomUUID(), name: "Abuela" });
    expect(res.code).toMatch(/^[A-Z2-9]{5}$/);
    const meta = await db.get(`rooms/${res.roomId}/meta`);
    expect(meta).toMatchObject({ state: "active", hostUid: "h", code: res.code, maxPlayers: 30 });
    expect(await db.get("userRooms/h/current")).toMatchObject({ roomId: res.roomId, code: res.code });
  });
  it("F37/F38: mismo requestId en paralelo y reintento → una sola sala", async () => {
    const { deps, db } = setup();
    const requestId = randomUUID();
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => H.createRoom(deps, "h", { requestId, name: "Abuela" })));
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => /** @type {any} */ (r).value);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const retry = await H.createRoom(deps, "h", { requestId, name: "Abuela" });
    for (const r of ok) expect(r).toEqual(retry);
    expect(Object.keys((await db.get("rooms")) ?? {})).toHaveLength(1);
  });
  it("F41: el mismo requestId de otro uid es independiente", async () => {
    const { deps } = setup();
    const requestId = randomUUID();
    const a = await H.createRoom(deps, "u1", { requestId, name: "Uno" });
    const b = await H.createRoom(deps, "u2", { requestId, name: "Dos" });
    expect(a.roomId).not.toBe(b.roomId);
  });
  it("F40: requestId inválido o nombre con HTML → invalid-argument", async () => {
    const { deps } = setup();
    expect((await rejects(H.createRoom(deps, "h", { requestId: "x", name: "A" }))).reason).toBe("invalid-request-id");
    expect((await rejects(H.createRoom(deps, "h", { requestId: randomUUID(), name: "<b>" }))).reason).toBe("invalid-name");
  });
  it("F2: colisión de código → elige otro", async () => {
    const { deps } = setup();
    const a = await H.createRoom(deps, "u1", { requestId: randomUUID(), name: "Uno" });
    const b = await H.createRoom(deps, "u2", { requestId: randomUUID(), name: "Dos" });
    expect(a.code).toBe("ABCDE");
    expect(b.code).not.toBe("ABCDE");
  });
  it("funciona con la primera pasada null del Admin SDK (E3)", async () => {
    const env = await playingRoom(["a"], { firstPassNull: true });
    expect((await live(env)).phase).toBe("playing");
  });
});

describe("joinRoom (1C)", () => {
  it("idempotente: reconectar conserva jugador, nombre y porotos", async () => {
    const env = await playingRoom(["a"]);
    const res = await H.joinRoom(env.deps, "a", { code: env.code.toLowerCase() });
    expect(res).toMatchObject({ rejoined: true, phase: "playing", roundKey: "r0001" });
    expect(await env.db.get(`rooms/${env.roomId}/members/a/name`)).toBe("Jugador a");
  });
  it("E12: 5 ingresos simultáneos con 28 miembros → solo entran 2", async () => {
    const env = setup();
    const { roomId, code } = await H.createRoom(env.deps, "h", { requestId: randomUUID(), name: "H" });
    for (let i = 0; i < 27; i++) await H.joinRoom(env.deps, `p${i}`, { code, name: `P ${i}` });
    const r = await Promise.allSettled(["x1", "x2", "x3", "x4", "x5"].map((u) => H.joinRoom(env.deps, u, { code, name: u })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    const l = normalizeLive(await env.db.get(`rooms/${roomId}/live`));
    expect(Object.values(l?.roster ?? {}).filter((s) => s === "active")).toHaveLength(30);
  });
  it("quien entra a mitad de ronda recibe su cartón de la semilla", async () => {
    const env = await playingRoom(["a"]);
    await H.joinRoom(env.deps, "tarde", { code: env.code, name: "Tarde" });
    const seed = await env.db.get(`roomPrivate/${env.roomId}/seeds/r0001`);
    expect(await cardOf(env, "tarde")).toEqual(deriveCard(seed, "tarde"));
  });
  it("código inexistente → not-found; límite de intentos", async () => {
    const env = setup();
    env.deps.limits = { joinPer10Min: 3 };
    expect((await rejects(H.joinRoom(env.deps, "z", { code: "ZZZZZ", name: "Z" }))).code).toBe("not-found");
    await rejects(H.joinRoom(env.deps, "z", { code: "ZZZZZ", name: "Z" }));
    await rejects(H.joinRoom(env.deps, "z", { code: "ZZZZZ", name: "Z" }));
    expect((await rejects(H.joinRoom(env.deps, "z", { code: "ZZZZZ", name: "Z" }))).reason).toBe("rate-limited");
  });
});

describe("rondas y premios (1D)", () => {
  it("doble toque de newRound → una sola ronda", async () => {
    const env = await playingRoom(["a"]);
    await H.endRound(env.deps, "h", { roomId: env.roomId, expectedRoundId: 1 });
    env.clock.t += 6000;
    await H.finalizeRound(env.deps, "a", { roomId: env.roomId, roundKey: "r0001" });
    const r = await Promise.allSettled([1, 2, 3].map(() => H.newRound(env.deps, "h", { roomId: env.roomId, expectedRoundId: 1 })));
    expect((await live(env)).roundKey).toBe("r0002");
    expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const x of r) if (x.status === "rejected") expect(x.reason.reason).toBe("already-advanced");
  });
  it("100 reclamos concurrentes → un solo pago por jugador y premio", async () => {
    const env = await playingRoom(["a", "b"]);
    await callUntilComplete(env, "a", "fig1");
    const claims = [];
    for (let i = 0; i < 100; i++) claims.push(H.claimPrize(env.deps, i % 2 ? "a" : "b", { roomId: env.roomId, roundKey: "r0001", type: "fig1" }));
    await Promise.allSettled(claims);
    const l = await live(env);
    expect(l.scores.a).toBe(50);
    expect(Object.keys(l.round?.prizes.fig1.winners ?? {})).toContain("a");
    expect(l.scores.b === 0 || l.scores.b === 50).toBe(true);
  });
  it("callNumber bloqueado durante la ventana y reclamo tardío rechazado", async () => {
    const env = await playingRoom(["a"]);
    const l = await callUntilComplete(env, "a", "fig1");
    const won = await H.claimPrize(env.deps, "a", { roomId: env.roomId, roundKey: "r0001", type: "fig1" });
    expect(won).toMatchObject({ won: true, points: 50, score: 50 });
    env.clock.t += 2000;
    const blocked = await rejects(H.callNumber(env.deps, "h", { roomId: env.roomId, expectedCount: l.round?.calledCount }));
    expect(blocked.reason).toBe("claim-window-open");
    expect(blocked.retryAfterMs).toBe(3000);
    env.clock.t += 3000;
    await H.callNumber(env.deps, "h", { roomId: env.roomId, expectedCount: l.round?.calledCount });
    const again = await H.claimPrize(env.deps, "a", { roomId: env.roomId, roundKey: "r0001", type: "fig1" });
    expect(again.won).toBe(true); // idempotente: ya ganado
  });
  it("un jugador sin el patrón completo no gana (el servidor valida con su cartón)", async () => {
    const env = await playingRoom(["a"]);
    const err = await rejects(H.claimPrize(env.deps, "a", { roomId: env.roomId, roundKey: "r0001", type: "full" }));
    expect(err.reason).toBe("pattern-incomplete");
  });
  it("F28 en funciones: tras ensureHost el anterior anfitrión no canta", async () => {
    const env = await playingRoom(["a", "b"]);
    env.clock.t += 5000;
    await env.db.set(`rooms/${env.roomId}/presence/a`, { slots: { s0: { at: env.clock.t, tab: "tabtabtab1" } } });
    env.clock.t += 100_000; // el anfitrión no tiene presencia
    await env.db.set(`rooms/${env.roomId}/presence/a`, { slots: { s0: { at: env.clock.t, tab: "tabtabtab1" } } });
    const res = await H.ensureHost(env.deps, "b", { roomId: env.roomId });
    expect(res).toMatchObject({ hostUid: "a", epoch: 2, transferred: true });
    const err = await rejects(H.callNumber(env.deps, "h", { roomId: env.roomId, expectedCount: 0, hostEpoch: 1 }));
    expect(err.reason).toBe("host-changed");
    expect(await env.db.get(`rooms/${env.roomId}/meta/hostUid`)).toBe("a");
  });
  it("removeMember libera el cupo y el removido no puede volver", async () => {
    const env = await playingRoom(["a"]);
    await H.removeMember(env.deps, "h", { roomId: env.roomId, uid: "a" });
    expect((await rejects(H.joinRoom(env.deps, "a", { code: env.code }))).reason).toBe("removed");
    expect((await rejects(H.claimPrize(env.deps, "a", { roomId: env.roomId, roundKey: "r0001", type: "fig1" }))).reason).toBe("not-member");
  });
  it("F43/F44: closing vencido sin clientes → joinRoom finaliza y escribe el historial", async () => {
    const env = await playingRoom(["a"]);
    await H.endRound(env.deps, "h", { roomId: env.roomId, expectedRoundId: 1 });
    env.clock.t += 3_600_000;
    await H.joinRoom(env.deps, "a", { code: env.code });
    const l = await live(env);
    expect(l.phase).toBe("finished");
    expect(l.round?.historyState).toBe("written");
    const h = await env.db.get(`rooms/${env.roomId}/history/r0001`);
    expect(h).toMatchObject({ roundKey: "r0001", closingReason: "manual", finishedAt: historyRecord(l).finishedAt });
    expect(h.prizes.fig1.deserted).toBe(true);
  });
});

describe("resistencia: 12 rondas automáticas (Soak, X6)", () => {
  it("sin bolas repetidas, sin premios duplicados, porotos invariantes e historial de la ronda 12", async () => {
    const players = ["a", "b", "c", "d"];
    const env = await playingRoom(players);
    let seq = 0;
    env.deps.rng = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
    for (let round = 1; round <= 12; round++) {
      for (;;) {
        const l = await live(env);
        if (l.phase !== "playing") break;
        // Todos reclaman todo lo que tengan completo (en paralelo).
        await Promise.allSettled(
          players.flatMap((p) =>
            /** @type {const} */ (["fig1", "fig2", "full"]).map((type) =>
              H.claimPrize(env.deps, p, { roomId: env.roomId, roundKey: l.roundKey, type }),
            ),
          ),
        );
        env.clock.t += 2000;
        const l2 = await live(env);
        if (l2.phase !== "playing") break;
        try {
          await H.callNumber(env.deps, "h", { roomId: env.roomId, expectedCount: l2.round?.calledCount });
        } catch (e) {
          if (/** @type {any} */ (e).reason !== "claim-window-open") throw e;
        }
      }
      const l = await live(env);
      expect(new Set(l.round?.called).size).toBe(l.round?.called.length);
      env.clock.t += 16_000;
      await H.finalizeRound(env.deps, "b", { roomId: env.roomId, roundKey: l.roundKey });
      if (round < 12) await H.newRound(env.deps, "h", { roomId: env.roomId, expectedRoundId: round });
    }
    const l = await live(env);
    expect(l.roundKey).toBe("r0012");
    expect(l.round?.historyState).toBe("written");
    const history = Object.values((await env.db.get(`rooms/${env.roomId}/history`)) ?? {});
    expect(history).toHaveLength(12);
    expect(scoreInvariantHolds(l, /** @type {any} */ (history))).toBe(true);
    const total = Object.values(l.scores).reduce((s, x) => s + x, 0);
    expect(total).toBeGreaterThanOrEqual(12 * 450);
  }, 30000);
});
