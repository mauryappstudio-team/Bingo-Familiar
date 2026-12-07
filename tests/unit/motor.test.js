// @ts-check
import { describe, expect, it } from "vitest";
import { completionIndex, prizeCells } from "../../shared/bingo-core.js";
import {
  applyCall,
  applyClaim,
  applyDealt,
  applyEndRound,
  applyEnsureHost,
  applyFinalize,
  applyHistoryWritten,
  applyJoin,
  applyLeave,
  applyNewRound,
  applyRemove,
  applyUpdateSettings,
  createLive,
  historyRecord,
  normalizeLive,
  scoreInvariantHolds,
} from "../../shared/bingo-engine.js";

/** @typedef {import("../../shared/bingo-engine.js").Live} Live */
/** @param {import("../../shared/bingo-engine.js").Result} r @returns {Live} */
const ok = (r) => {
  if (!r.ok) throw new Error(`esperaba ok, llegó ${r.reason}`);
  return r.live;
};

// Cartón fijo: B 1-5, I 16-20, N 31-35, G 46-50, O 61-65.
const CARD = [
  [1, 2, 3, 4, 5],
  [16, 17, 18, 19, 20],
  [31, 32, 0, 34, 35],
  [46, 47, 48, 49, 50],
  [61, 62, 63, 64, 65],
];
// Otro cartón: B 6-10, …
const CARD_B = CARD.map((col, c) => col.map((n, r) => (c === 2 && r === 2 ? 0 : n + 5)));

/** rng que elige una bola concreta entre las restantes. @param {Live} live @param {number} ball */
function pick(live, ball) {
  const used = new Set(live.round?.called);
  const remaining = [];
  for (let n = 1; n <= 75; n++) if (!used.has(n)) remaining.push(n);
  const i = remaining.indexOf(ball);
  if (i < 0) throw new Error(`bola ${ball} ya cantada`);
  return () => (i + 0.5) / remaining.length;
}

/** Sala con anfitrión h y jugadores a, b en `playing`. */
function playing() {
  let live = createLive("h");
  live = ok(applyJoin(live, "a"));
  live = ok(applyJoin(live, "b"));
  live = ok(applyNewRound(live, "h", 1, 0, 1000));
  live = ok(applyDealt(live, "r0001", 1000));
  return live;
}

/** Canta bolas en orden, avanzando 2 s cada una. @param {Live} live @param {number[]} balls @param {number} t */
function callAll(live, balls, t) {
  for (const b of balls) {
    t += 2000;
    live = ok(applyCall(live, "h", 1, /** @type {any} */ (live.round).calledCount, t, pick(live, b)));
  }
  return { live, t };
}

const CORNERS_A = [1, 5, 61, 65];

describe("membresía y anfitrión (O2, X3)", () => {
  it("cupo de 30 y unión idempotente", () => {
    let live = createLive("h");
    for (let i = 0; i < 29; i++) live = ok(applyJoin(live, `p${i}`));
    const again = applyJoin(live, "p0");
    expect(again.ok && again.info).toBe("already-member");
    const full = applyJoin(live, "extra");
    expect(!full.ok && full.reason).toBe("room-full");
  });
  it("un removido no puede volver; quien sale sí", () => {
    let live = playing();
    live = ok(applyRemove(live, "h", 1, "a"));
    expect(applyJoin(live, "a").ok).toBe(false);
    live = ok(applyLeave(live, "b"));
    live = ok(applyJoin(live, "b"));
    expect(live.roster.b).toBe("active");
  });
  it("F28: tras el traspaso el anfitrión anterior pierde privilegios", () => {
    let live = playing();
    live = ok(applyEnsureHost(live, "a", { hostOnline: false, onlineUids: new Set(["a", "b"]) }));
    expect(live.host).toEqual({ uid: "a", epoch: 2 });
    const t = 999999;
    for (const r of [
      applyCall(live, "h", 1, 0, t, () => 0),
      applyEndRound(live, "h", 1, 1, t),
      applyUpdateSettings(live, "h", 1, live.nextSettings),
      applyRemove(live, "h", 1, "b"),
      applyNewRound(live, "h", 1, 1, t),
    ]) {
      expect(!r.ok && r.reason).toBe("host-changed");
    }
  });
  it("ensureHost no hace nada si el anfitrión está presente", () => {
    const live = playing();
    const r = applyEnsureHost(live, "a", { hostOnline: true, onlineUids: new Set(["h", "a"]) });
    expect(r.ok && r.info).toBe("host-present");
  });
  it("si sale el anfitrión, el rol pasa al miembro más antiguo en línea", () => {
    const live = ok(applyLeave(playing(), "h", { onlineUids: new Set(["b"]) }));
    expect(live.host.uid).toBe("b");
    expect(live.host.epoch).toBe(2);
  });
});

describe("cantado (§7, §8.2)", () => {
  it("rechaza con expectedCount antiguo y respeta el intervalo mínimo", () => {
    let live = playing();
    live = ok(applyCall(live, "h", 1, 0, 3000, () => 0));
    const stale = applyCall(live, "h", 1, 0, 6000, () => 0);
    expect(!stale.ok && stale.reason).toBe("stale-count");
    const soon = applyCall(live, "h", 1, 1, 3500, () => 0);
    expect(!soon.ok && soon.reason).toBe("too-soon");
  });
  it("nunca repite bolas y la bola 75 abre la ventana final de 15 s", () => {
    let live = playing();
    let t = 1000;
    for (let i = 0; i < 75; i++) {
      t += 2000;
      live = ok(applyCall(live, "h", 1, i, t, () => 0.999999));
    }
    expect(new Set(live.round?.called).size).toBe(75);
    expect(live.phase).toBe("closing");
    expect(live.round?.closing).toEqual({ reason: "allBalls", closesAt: t + 15000 });
  });
  it("no se canta en lobby ni con ventana abierta", () => {
    const lobby = createLive("h");
    expect(applyCall(lobby, "h", 1, 0, 1, () => 0).ok).toBe(false);
    let { live, t } = callAll(playing(), CORNERS_A, 1000);
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t + 100));
    const r = applyCall(live, "h", 1, 4, t + 2500, () => 0);
    expect(!r.ok && r.reason).toBe("claim-window-open");
    expect(!r.ok && r.retryAfterMs).toBe(5100 - 2500);
    // Pasada la ventana se cierra de forma perezosa y se puede cantar.
    live = ok(applyCall(live, "h", 1, 4, t + 5200, () => 0));
    expect(live.round?.prizes.fig1.status).toBe("closed");
  });
});

describe("premios sameBall (§8.2, X4, O3)", () => {
  it("rechaza patrón incompleto y premio de otra ronda", () => {
    const { live, t } = callAll(playing(), [1, 5, 61], 1000);
    const r = applyClaim(live, "a", "r0001", "fig1", CARD, t);
    expect(!r.ok && r.reason).toBe("pattern-incomplete");
    const r2 = applyClaim(live, "a", "r0002", "fig1", CARD, t);
    expect(!r2.ok && r2.reason).toBe("stale-round");
  });
  it("F32: A completó antes y reclama dentro de la ventana de B → ganan ambos", () => {
    // A (CARD) completa esquinas con 65 (bola 4). B (CARD_B) con 70 (bola 6).
    let { live, t } = callAll(playing(), [1, 5, 61, 65, 6, 10, 66, 70], 1000);
    expect(completionIndex(CARD, prizeCells(live.nextSettings, "fig1"), live.round?.called ?? [])).toBe(4);
    live = ok(applyClaim(live, "b", "r0001", "fig1", CARD_B, t));
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t + 2000));
    const p = live.round?.prizes.fig1;
    expect(p?.windowIndex).toBe(8);
    expect(p?.windowBall).toBe(70);
    expect(p?.winners.a).toMatchObject({ points: 50, completionIndex: 4, completionBall: 65 });
    expect(p?.winners.b).toMatchObject({ points: 50, completionIndex: 8, completionBall: 70 });
    expect(live.scores).toMatchObject({ a: 50, b: 50 });
  });
  it("F33: el reclamo a los 6 s queda fuera de la ventana", () => {
    let { live, t } = callAll(playing(), [1, 5, 61, 65, 6, 10, 66, 70], 1000);
    live = ok(applyClaim(live, "b", "r0001", "fig1", CARD_B, t));
    const r = applyClaim(live, "a", "r0001", "fig1", CARD, t + 6000);
    expect(!r.ok && r.reason).toBe("prize-closed");
    // El cierre de la ventana se confirma igual (r.live).
    expect(!r.ok && r.live?.round?.prizes.fig1.status).toBe("closed");
  });
  it("reclamo repetido es idempotente y no suma dos veces", () => {
    let { live, t } = callAll(playing(), CORNERS_A, 1000);
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t));
    const again = applyClaim(live, "a", "r0001", "fig1", CARD, t + 1);
    expect(again.ok && again.info).toBe("already-awarded");
    expect(live.scores.a).toBe(50);
  });
  it("F35: ventanas de Figura 1 y 2 con la misma bola; el cantado espera a ambas", () => {
    // Figura 2 por defecto: cruz (columna N y fila central).
    const cross = [31, 32, 34, 35, 3, 18, 48, 63];
    let { live, t } = callAll(playing(), [...CORNERS_A, ...cross], 1000);
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t));
    live = ok(applyClaim(live, "a", "r0001", "fig2", CARD, t + 3000));
    expect(live.round?.prizes.fig1.windowIndex).toBe(live.round?.prizes.fig2.windowIndex);
    expect(applyCall(live, "h", 1, 12, t + 5500, () => 0).ok).toBe(false);
    expect(applyCall(live, "h", 1, 12, t + 8100, () => 0).ok).toBe(true);
  });
  it("último premio con ganador → closing con coganadores hasta closesAt; luego finished", () => {
    let live = playing();
    let t = 1000;
    // Cantar todas las bolas de CARD y CARD_B (las 48) para completar los tres premios.
    const rest = [...CARD.flat(), ...CARD_B.flat()].filter((n) => n > 0 && !CORNERS_A.includes(n));
    const balls = [...CORNERS_A, ...rest];
    ({ live, t } = callAll(live, balls.slice(0, 4), t));
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t));
    t += 6000;
    ({ live, t } = callAll(live, balls.slice(4, 24), t));
    live = ok(applyClaim(live, "a", "r0001", "fig2", CARD, t));
    t += 6000;
    ({ live, t } = callAll(live, balls.slice(24), t));
    live = ok(applyClaim(live, "a", "r0001", "full", CARD, t));
    expect(live.phase).toBe("closing");
    expect(live.round?.closing?.reason).toBe("allPrizes");
    live = ok(applyClaim(live, "b", "r0001", "full", CARD_B, t + 4000));
    expect(Object.keys(live.round?.prizes.full.winners ?? {})).toEqual(["a", "b"]);
    const early = applyFinalize(live, "r0001", t + 4500);
    expect(!early.ok && early.reason).toBe("too-soon");
    live = ok(applyFinalize(live, "r0001", t + 5000));
    expect(live.phase).toBe("finished");
    expect(live.round?.historyState).toBe("pending");
    // X6: newRound no avanza sin historial escrito.
    const blocked = applyNewRound(live, "h", 1, 1, t + 6000);
    expect(!blocked.ok && blocked.reason).toBe("history-pending");
    const h = historyRecord(live);
    expect(historyRecord(live)).toEqual(h);
    live = ok(applyHistoryWritten(live, "r0001"));
    expect(scoreInvariantHolds(live, [h])).toBe(true);
    expect(live.scores).toEqual({ h: 0, a: 450, b: 300 });
    live = ok(applyNewRound(live, "h", 1, 1, t + 7000));
    expect(live.roundKey).toBe("r0002");
    expect(live.scores.a).toBe(450); // los porotos se conservan entre rondas
  });
  it("cierre manual: margen de 5 s y reclamos de premios abiertos con ventana acotada", () => {
    let { live, t } = callAll(playing(), CORNERS_A, 1000);
    live = ok(applyEndRound(live, "h", 1, 1, t));
    expect(live.round?.closing).toEqual({ reason: "manual", closesAt: t + 5000 });
    live = ok(applyClaim(live, "a", "r0001", "fig1", CARD, t + 3000));
    expect(live.round?.prizes.fig1.windowClosesAt).toBe(t + 5000);
    expect(applyFinalize(live, "r0001", t + 5000).ok).toBe(true);
  });
});

describe("historial guardado por RTDB", () => {
  it("el invariante acepta premios desiertos sin winners (objeto vacío omitido)", () => {
    const live = playing();
    const h = /** @type {any} */ (JSON.parse(JSON.stringify(historyRecord(/** @type {any} */ ({ ...live, round: { ...live.round, finishedAt: 1 } })))));
    for (const t of ["fig1", "fig2", "full"]) delete h.prizes[t].winners;
    expect(scoreInvariantHolds({ ...live, round: null }, [h])).toBe(true);
  });
});

describe("normalizeLive (E21)", () => {
  it("rellena nodos vacíos que RTDB omite", () => {
    const raw = JSON.parse(JSON.stringify(playing()));
    delete raw.scores;
    delete raw.round.called;
    delete raw.round.prizes.fig1.winners;
    const live = normalizeLive(raw);
    expect(live?.scores).toEqual({});
    expect(live?.round?.called).toEqual([]);
    expect(live?.round?.prizes.fig1.winners).toEqual({});
    expect(normalizeLive(null)).toBeNull();
  });
});
