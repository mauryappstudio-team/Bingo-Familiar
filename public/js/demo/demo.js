// @ts-check
/**
 * Demo local jugable de Bingo Familiar.
 *
 * Usa el MISMO motor que las Cloud Functions (`shared/bingo-engine.js`), pero
 * ejecutado en el navegador con jugadores simulados. Sirve para mostrar el
 * juego sin servidores, cuentas ni costos. No se conecta a Firebase.
 */
import { COLUMNS, PRIZE_TYPES, ballLabel, cardFromSource, completionIndex, markedCells, prizeCells, normalizeName } from "../shared/bingo-core.js";
import {
  applyCall,
  applyClaim,
  applyDealt,
  applyEndRound,
  applyFinalize,
  applyHistoryWritten,
  applyJoin,
  applyNewRound,
  createLive,
  historyRecord,
} from "../shared/bingo-engine.js";

/** @typedef {import("../shared/bingo-engine.js").Live} Live */
/** @typedef {"fig1" | "fig2" | "full"} PrizeType */

const ME = "yo";
const BOT_NAMES = ["Abuela Nena", "Tío Lucho", "Prima Coni", "Don Pato", "Vale", "Tata Juan", "Feña", "Mati"];
const PRIZE_LABEL = { fig1: "Figura 1", fig2: "Figura 2", full: "Cartón lleno" };

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** Fuente de enteros de 32 bits (xorshift) con semilla del navegador. */
function source() {
  const seed = new Uint32Array(1);
  crypto.getRandomValues(seed);
  let x = seed[0] || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>>= 0);
  };
}
const rng = () => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
};

const state = {
  /** @type {Live} */ live: createLive(ME),
  /** @type {Record<string, number[][]>} */ cards: {},
  /** @type {Record<string, string>} */ names: { [ME]: "Jugador 01" },
  /** @type {ReturnType<typeof historyRecord>[]} */ history: [],
  /** @type {Set<string>} */ botPlans: new Set(),
  auto: false,
  lastAutoCall: 0,
  /** @type {Live | null} */ prev: null,
  voice: false,
};

/** @param {string} text */
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.remove("hidden");
  clearTimeout(/** @type {any} */ (toast).timer);
  /** @type {any} */ (toast).timer = setTimeout(() => t.classList.add("hidden"), 2600);
}

function confetti() {
  const box = $("confetti");
  const colors = ["#e85d3a", "#ffd166", "#2e7d4f", "#1fa2c4", "#5a3e85"];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement("i");
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.6}s`;
    box.appendChild(p);
    setTimeout(() => p.remove(), 2600);
  }
}

/** @param {string} text */
function say(text) {
  $("announcer").textContent = text;
  if (state.voice && "speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-CL";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
}

/** Aplica una transición; ignora rechazos esperables. @param {(l: Live) => import("../shared/bingo-engine.js").Result} fn */
function apply(fn) {
  const r = fn(state.live);
  if (r.ok) state.live = r.live;
  else if (r.live) state.live = r.live;
  render();
  return r;
}

function startRound() {
  const expected = state.live.roundId;
  if (state.live.round && state.live.round.historyState === "pending") {
    state.history.push(historyRecord(state.live));
    apply((l) => applyHistoryWritten(l, l.roundKey));
  }
  const r = apply((l) => applyNewRound(l, ME, l.host.epoch, expected, Date.now()));
  if (!r.ok) return;
  state.cards = {};
  for (const uid of Object.keys(state.live.roster)) state.cards[uid] = cardFromSource(source());
  state.botPlans.clear();
  apply((l) => applyDealt(l, l.roundKey, Date.now()));
  toast(`¡Comienza la ronda ${state.live.roundId}!`);
}

function callBall() {
  const r = apply((l) => applyCall(l, ME, l.host.epoch, l.round?.calledCount ?? 0, Date.now(), rng));
  if (!r.ok && r.reason === "claim-window-open") toast("¡Revisen sus cartones! Esperando la ventana…");
}

/** @param {string} uid @param {PrizeType} type */
function claim(uid, type) {
  const r = apply((l) => applyClaim(l, uid, l.roundKey, type, state.cards[uid] ?? null, Date.now()));
  if (uid === ME && !r.ok) {
    const msg = { "prize-closed": "Ese premio ya se cerró.", "pattern-incomplete": "Aún te faltan números." };
    toast(/** @type {any} */ (msg)[r.reason] ?? "No se pudo cantar.");
  }
}

/** Planifica reclamos de los jugadores simulados con demoras humanas. */
function planBots() {
  const l = state.live;
  if (!l.round || (l.phase !== "playing" && l.phase !== "closing")) return;
  for (const uid of Object.keys(l.roster)) {
    if (uid === ME) continue;
    for (const type of PRIZE_TYPES) {
      const key = `${l.roundKey}:${uid}:${type}`;
      if (state.botPlans.has(key) || l.round.prizes[type].winners[uid] || l.round.prizes[type].status === "closed") continue;
      const card = state.cards[uid];
      if (!card || completionIndex(card, prizeCells(l.round.settings, type), l.round.called) === null) continue;
      state.botPlans.add(key);
      const roundKey = l.roundKey;
      setTimeout(() => {
        if (state.live.roundKey === roundKey) claim(uid, type);
      }, 500 + Math.random() * 5500);
    }
  }
}

/** Efectos solo por diferencias observadas en vivo (§9.7). */
function effects() {
  const prev = state.prev;
  const l = state.live;
  state.prev = l;
  if (!prev || !l.round) return;
  const prevCount = prev.roundKey === l.roundKey ? prev.round?.calledCount ?? 0 : 0;
  if (l.round.calledCount > prevCount) {
    const ball = l.round.called[l.round.calledCount - 1];
    const el = $("ball");
    el.classList.remove("pop");
    void el.offsetWidth;
    el.classList.add("pop");
    say(`${COLUMNS[Math.floor((ball - 1) / 15)]} ${ball}`);
  }
  for (const type of PRIZE_TYPES) {
    const before = prev.roundKey === l.roundKey ? prev.round?.prizes[type].winners ?? {} : {};
    for (const uid of Object.keys(l.round.prizes[type].winners)) {
      if (before[uid]) continue;
      const w = l.round.prizes[type].winners[uid];
      if (uid === ME) {
        confetti();
        toast(`¡Ganaste ${PRIZE_LABEL[type]}! +${w.points} porotos`);
      } else toast(`${state.names[uid]} ganó ${PRIZE_LABEL[type]} con ${ballLabel(w.completionBall)}`);
    }
  }
  if (prev.phase !== "finished" && l.phase === "finished") toast("Ronda terminada. ¡Pulsa «Nueva ronda»!");
}

function renderCard() {
  const l = state.live;
  const card = state.cards[ME];
  const table = $("mycard");
  if (!card || !l.round) {
    table.innerHTML = "";
    return;
  }
  const marks = markedCells(card, l.round.called);
  const need = new Set(
    PRIZE_TYPES.filter((t) => t !== "full" && l.round?.prizes[t].status === "open").flatMap((t) =>
      prizeCells(/** @type {any} */ (l.round).settings, t).map((c) => `${c.c},${c.r}`),
    ),
  );
  const head = `<tr>${COLUMNS.map((c) => `<th scope="col">${c}</th>`).join("")}</tr>`;
  let rows = "";
  for (let r = 0; r < 5; r++) {
    rows += "<tr>";
    for (let c = 0; c < 5; c++) {
      const free = c === 2 && r === 2;
      const cls = [free ? "free" : marks[c][r] ? "marked" : "", need.has(`${c},${r}`) ? "need" : ""].join(" ");
      const label = free ? "Casilla libre" : `${COLUMNS[c]} ${card[c][r]}${marks[c][r] ? ", marcado" : ""}`;
      rows += `<td class="${cls}" aria-label="${label}">${free ? "⭐" : card[c][r]}</td>`;
    }
    rows += "</tr>";
  }
  table.innerHTML = head + rows;
}

function renderPrizes() {
  const l = state.live;
  const box = $("prizes");
  box.textContent = "";
  if (!l.round) return;
  const now = Date.now();
  for (const type of PRIZE_TYPES) {
    const p = l.round.prizes[type];
    const settings = l.round.settings;
    const name = type === "full" ? "Cartón lleno" : settings[type].name;
    const winners = Object.keys(p.winners).map((u) => state.names[u]).join(", ");
    const myCard = state.cards[ME];
    const complete = Boolean(myCard) && completionIndex(myCard, prizeCells(settings, type), l.round.called) !== null;
    const div = document.createElement("div");
    div.className = `prize ${p.status}`;
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = `${type === "full" ? name : `${PRIZE_LABEL[type]}: ${name}`} · ${settings[type].points} porotos`;
    const sub = document.createElement("small");
    sub.textContent =
      p.status === "window"
        ? `¡Ventana abierta! ${Math.max(0, Math.ceil(((p.windowClosesAt ?? now) - now) / 1000))} s · ${winners}`
        : p.status === "closed"
          ? winners
            ? `Ganó: ${winners}`
            : "Desierto"
          : "En juego";
    info.append(title, sub);
    const btn = document.createElement("button");
    btn.className = "accent";
    btn.textContent = p.winners[ME] ? "✔ Ganado" : "¡Cantar!";
    btn.disabled = Boolean(p.winners[ME]) || p.status === "closed" || !complete || (l.phase !== "playing" && l.phase !== "closing");
    btn.setAttribute("aria-label", `Cantar ${PRIZE_LABEL[type]}`);
    btn.onclick = () => claim(ME, type);
    div.append(info, btn);
    box.append(div);
  }
}

function render() {
  const l = state.live;
  effects();
  const round = l.round;
  const called = round?.called ?? [];
  const last = called.at(-1);
  $("ball").textContent = last ? ballLabel(last) : "—";
  const phaseText = { lobby: "En la sala", dealing: "Repartiendo cartones…", playing: "¡A jugar!", closing: "Cerrando ronda…", finished: "Ronda terminada" };
  let phase = phaseText[l.phase];
  if (l.phase === "closing" && round?.closing) phase += ` (${Math.max(0, Math.ceil((round.closing.closesAt - Date.now()) / 1000))} s)`;
  $("phase").textContent = phase;
  $("count").textContent = `${called.length} de 75 bolas`;
  $("round-label").textContent = round ? `· ronda ${l.roundId}` : "";
  const recent = $("recent");
  recent.textContent = "";
  for (const b of called.slice(-6, -1).reverse()) {
    const s = document.createElement("span");
    s.textContent = ballLabel(b);
    recent.append(s);
  }
  renderCard();
  renderPrizes();
  const scores = $("scores");
  scores.textContent = "";
  Object.entries(l.scores)
    .sort((a, b) => b[1] - a[1])
    .forEach(([uid, pts]) => {
      const li = document.createElement("li");
      const n = document.createElement("span");
      n.textContent = `${state.names[uid]}${uid === ME ? " (tú)" : ""}`;
      const p = document.createElement("strong");
      p.textContent = `${pts} porotos`;
      li.append(n, p);
      scores.append(li);
    });
  const set = new Set(called);
  $("board").innerHTML = Array.from({ length: 75 }, (_, i) => `<span class="${set.has(i + 1) ? "on" : ""}">${i + 1}</span>`).join("");
  /** @type {HTMLButtonElement} */ ($("call")).disabled = l.phase !== "playing";
  /** @type {HTMLButtonElement} */ ($("end")).disabled = l.phase !== "playing";
  $("next").classList.toggle("hidden", l.phase !== "finished" && l.phase !== "lobby");
  planBots();
}

function tick() {
  const l = state.live;
  const now = Date.now();
  if (l.phase === "closing" && l.round?.closing && now >= l.round.closing.closesAt) {
    apply((x) => applyFinalize(x, x.roundKey, now));
  }
  if (state.auto && state.live.phase === "playing" && now - state.lastAutoCall > 2300) {
    state.lastAutoCall = now;
    callBall();
  }
  if (state.live.round && (state.live.phase === "closing" || openWindow())) render();
}

function openWindow() {
  return PRIZE_TYPES.some((t) => state.live.round?.prizes[t].status === "window");
}

$("start").onclick = () => {
  const name = normalizeName(/** @type {HTMLInputElement} */ ($("name")).value) ?? "Jugador 01";
  const bots = Number(/** @type {HTMLSelectElement} */ ($("bots")).value);
  const theme = /** @type {HTMLSelectElement} */ ($("theme")).value;
  if (theme) document.documentElement.dataset.theme = theme;
  document.body.classList.toggle("big", /** @type {HTMLInputElement} */ ($("bigtext")).checked);
  state.voice = /** @type {HTMLInputElement} */ ($("voice")).checked;
  state.names[ME] = name;
  for (let i = 0; i < bots; i++) {
    const uid = `bot${i}`;
    state.names[uid] = BOT_NAMES[i];
    const r = applyJoin(state.live, uid);
    if (r.ok) state.live = r.live;
  }
  $("screen-home").classList.add("hidden");
  $("screen-game").classList.remove("hidden");
  $("room-pill").textContent = "Sala DEMO1";
  render();
  startRound();
  setInterval(tick, 250);
};
$("call").onclick = callBall;
$("next").onclick = startRound;
$("end").onclick = () => apply((l) => applyEndRound(l, ME, l.host.epoch, l.roundId, Date.now()));
$("auto").onclick = () => {
  state.auto = !state.auto;
  $("auto").textContent = `Auto: ${state.auto ? "encendido" : "apagado"}`;
  $("auto").setAttribute("aria-pressed", String(state.auto));
};

// Gancho solo para pruebas automáticas y capturas (no afecta el juego).
/** @type {any} */ (window).__bfDemo = { state, callBall, claim, startRound };
