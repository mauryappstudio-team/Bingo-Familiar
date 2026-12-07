// @ts-check
/**
 * Pantalla de juego real (entrega 1E): Firebase Emulator Suite + Cloud Functions.
 * Toda la lógica de juego corre en el servidor; esta página solo muestra el
 * estado en vivo y envía las acciones. Los nombres se insertan siempre como
 * texto (textContent), nunca como HTML.
 */
import { createApi } from "./api.js";
import { ensureSignedIn, shortUid } from "./auth.js";
import { initFirebase } from "./firebase.js";
import { PRIZES, createRoomController } from "./room-controller.js";
import { COLUMNS, ballLabel, markedCells, prizeCells } from "./shared/bingo-core.js";

const PRIZE_LABEL = { fig1: "Figura 1", fig2: "Figura 2", full: "Cartón lleno" };
const PHASE_LABEL = {
  lobby: "Sala de espera",
  dealing: "Repartiendo cartones…",
  playing: "¡A jugar!",
  closing: "Cerrando la ronda…",
  finished: "Ronda terminada",
};

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** @param {string} id */
const btn = (id) => /** @type {HTMLButtonElement} */ ($(id));

/** @param {string} text */
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.remove("hidden");
  clearTimeout(/** @type {any} */ (toast).timer);
  /** @type {any} */ (toast).timer = setTimeout(() => t.classList.add("hidden"), 3000);
}

function confetti() {
  const box = $("confetti");
  const colors = ["#e85d3a", "#ffd166", "#2e7d4f", "#1fa2c4", "#5a3e85"];
  for (let i = 0; i < 60; i++) {
    const p = document.createElement("i");
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.6}s`;
    box.appendChild(p);
  }
  setTimeout(() => (box.textContent = ""), 2600);
}

let voice = false;
/** @param {string} text */
function say(text) {
  $("announcer").textContent = text;
  if (voice && "speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-CL";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
}

/** @param {string} text @param {string} state @param {Record<string, string>} [data] */
function setStatus(text, state, data = {}) {
  const el = $("fb-status");
  el.textContent = text;
  el.dataset.state = state;
  for (const [k, v] of Object.entries(data)) el.dataset[k] = v;
}

/** Ejecuta una acción mostrando el error en español. @param {() => Promise<unknown>} fn */
async function act(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(/** @type {Error} */ (e).message || "No se pudo completar la acción.");
    return undefined;
  }
}

/** @type {ReturnType<typeof createRoomController>} */
let ctl;
let uid = "";
let auto = false;
/** @type {any} */
let autoTimer = null;

function nameOf(/** @type {string} */ u) {
  return ctl.state.members?.[u]?.name ?? `Jugador ${shortUid(u)}`;
}

function renderCard() {
  const { live, card } = ctl.state;
  const table = $("mycard");
  table.textContent = "";
  $("card-hint").classList.toggle("hidden", Boolean(card && live?.round));
  if (!card || !live?.round) return;
  const marks = markedCells(card, live.round.called);
  const need = new Set(
    PRIZES.filter((t) => t !== "full" && live.round?.prizes[t].status === "open").flatMap((t) =>
      prizeCells(/** @type {any} */ (live.round).settings, t).map((c) => `${c.c},${c.r}`),
    ),
  );
  const head = document.createElement("tr");
  for (const c of COLUMNS) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = c;
    head.appendChild(th);
  }
  table.appendChild(head);
  for (let r = 0; r < 5; r++) {
    const tr = document.createElement("tr");
    for (let c = 0; c < 5; c++) {
      const td = document.createElement("td");
      const free = c === 2 && r === 2;
      td.className = [free ? "free" : marks[c][r] ? "marked" : "", need.has(`${c},${r}`) ? "need" : ""].join(" ").trim();
      td.textContent = free ? "⭐" : String(card[c][r]);
      td.setAttribute("aria-label", free ? "Casilla libre" : `${COLUMNS[c]} ${card[c][r]}${marks[c][r] ? ", marcado" : ""}`);
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
}

function renderPrizes() {
  const { live } = ctl.state;
  const box = $("prizes");
  box.textContent = "";
  const claimable = new Set(ctl.claimable());
  for (const t of PRIZES) {
    const p = live?.round?.prizes[t];
    const settings = /** @type {any} */ (live?.round?.settings ?? live?.nextSettings);
    const row = document.createElement("div");
    row.className = `prize ${p?.status === "window" ? "window" : p?.status === "closed" ? "closed" : ""}`;
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = `${PRIZE_LABEL[t]}${t !== "full" && settings?.[t]?.name ? ` · ${settings[t].name}` : ""}`;
    const small = document.createElement("small");
    const winners = Object.keys(p?.winners ?? {}).map(nameOf);
    small.textContent = winners.length ? `Ganó: ${winners.join(", ")}` : `${settings?.[t]?.points ?? ""} porotos`;
    info.append(title, small);
    const b = document.createElement("button");
    b.textContent = p?.winners?.[uid] ? "¡Ganado!" : "¡Bingo!";
    b.dataset.testid = `reclamar-${t}`;
    b.disabled = !claimable.has(t);
    b.addEventListener("click", async () => {
      b.disabled = true;
      const r = await act(() => ctl.claim(t));
      if (r) {
        confetti();
        toast(`¡Ganaste ${PRIZE_LABEL[t]}! +${/** @type {any} */ (r).points} porotos`);
      }
    });
    row.append(info, b);
    box.appendChild(row);
  }
}

function renderPlayers() {
  const { live } = ctl.state;
  const list = $("players");
  list.textContent = "";
  if (!live) return;
  const uids = Object.keys(live.roster).filter((u) => live.roster[u] === "active");
  uids.sort((a, b) => (live.scores[b] ?? 0) - (live.scores[a] ?? 0) || (live.joinOrder[a] ?? 0) - (live.joinOrder[b] ?? 0));
  for (const u of uids) {
    const li = document.createElement("li");
    li.dataset.uid = u;
    const left = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = `dot ${ctl.online(u) ? "on" : ""}`;
    dot.title = ctl.online(u) ? "En línea" : "Desconectado";
    const name = document.createElement("span");
    name.textContent = `${nameOf(u)}${u === live.host.uid ? " 👑" : ""}${u === uid ? " (tú)" : ""}`;
    left.append(dot, name);
    const pts = document.createElement("span");
    pts.textContent = `${live.scores[u] ?? 0} 🫘`;
    li.append(left, pts);
    if (ctl.isHost() && u !== uid && !ctl.online(u)) {
      const x = document.createElement("button");
      x.className = "secondary";
      x.textContent = "Quitar";
      x.style.minHeight = "32px";
      x.style.padding = "4px 8px";
      x.addEventListener("click", () => act(() => ctl.remove(u)));
      li.appendChild(x);
    }
    list.appendChild(li);
  }
}

function renderHistory() {
  const list = $("history");
  list.textContent = "";
  for (const h of ctl.state.history) {
    const li = document.createElement("li");
    const n = Object.values(h.prizes ?? {}).reduce((a, p) => a + Object.keys(/** @type {any} */ (p)?.winners ?? {}).length, 0);
    li.textContent = `Ronda ${Number(String(h.key).slice(1))}: ${h.calledCount ?? h.called?.length ?? 0} bolas, ${n} premio(s)`;
    list.appendChild(li);
  }
}

function render() {
  if (!ctl) return; // los listeners de conexión pueden avisar antes de terminar el arranque
  const s = ctl.state;
  const inRoom = Boolean(s.roomId);
  $("screen-home").classList.toggle("hidden", inRoom);
  $("screen-game").classList.toggle("hidden", !inRoom);
  setStatus(s.connected ? `🟢 Conectado · ${shortUid(uid)}` : "🟠 Reconectando…", s.connected ? "ready" : "offline", { uid });
  if (!inRoom) return;
  if (s.kicked) {
    toast(s.kicked === "removed" ? "El anfitrión te sacó de la sala." : "Ya no estás en esta sala.");
    ctl.detach();
    Object.assign(s, { roomId: null, code: null, live: null });
    render();
    return;
  }
  const live = s.live;
  $("room-code").textContent = s.code ?? "—";
  const host = ctl.isHost();
  $("role").textContent = host ? "Eres el anfitrión 👑" : live ? `Anfitrión: ${nameOf(live.host.uid)}` : "";
  $("host-controls").classList.toggle("hidden", !host);
  $("phase").textContent = live ? PHASE_LABEL[live.phase] : "Cargando…";
  $("phase").dataset.phase = live?.phase ?? "";
  const called = live?.round?.called ?? [];
  $("count").textContent = `${called.length} de 75 bolas`;
  $("ball").textContent = called.length ? ballLabel(/** @type {number} */ (called.at(-1))) : "—";
  $("recent").textContent = "";
  for (const b of called.slice(-6, -1).reverse()) {
    const sp = document.createElement("span");
    sp.textContent = ballLabel(b);
    $("recent").appendChild(sp);
  }
  $("round-label").textContent = live?.roundId ? `· ronda ${live.roundId}` : "";
  $("round-label").dataset.round = String(live?.roundId ?? 0);
  const phase = live?.phase;
  btn("next").disabled = !(phase === "lobby" || (phase === "finished" && live?.round?.historyState === "written"));
  btn("call").disabled = phase !== "playing";
  btn("end").disabled = phase !== "playing";
  btn("auto").disabled = phase !== "playing";
  renderCard();
  renderPrizes();
  renderPlayers();
  renderHistory();
}

/** Efectos por diferencias observadas en vivo (bola nueva, premios ajenos). */
function onEvent(/** @type {any} */ e) {
  if (e.type !== "live" || !e.prev || !e.live?.round) return;
  const prev = e.prev;
  const l = e.live;
  const prevCount = prev.roundKey === l.roundKey ? prev.round?.calledCount ?? 0 : 0;
  if (l.round.calledCount > prevCount) {
    const ball = l.round.called[l.round.calledCount - 1];
    const el = $("ball");
    el.classList.remove("pop");
    void el.offsetWidth;
    el.classList.add("pop");
    say(`${COLUMNS[Math.floor((ball - 1) / 15)]} ${ball}`);
  }
  for (const t of PRIZES) {
    const before = prev.roundKey === l.roundKey ? prev.round?.prizes[t].winners ?? {} : {};
    for (const w of Object.keys(l.round.prizes[t].winners)) {
      if (!before[w] && w !== uid) toast(`${nameOf(w)} ganó ${PRIZE_LABEL[/** @type {"fig1"} */ (t)]}`);
    }
  }
  if (prev.roundKey !== l.roundKey) toast(`¡Comienza la ronda ${l.roundId}!`);
  if (prev.phase !== "finished" && l.phase === "finished") toast("Ronda terminada.");
}

function setAuto(/** @type {boolean} */ on) {
  auto = on;
  btn("auto").textContent = `Auto: ${on ? "encendido" : "apagado"}`;
  btn("auto").setAttribute("aria-pressed", String(on));
  clearInterval(autoTimer);
  if (on) {
    autoTimer = setInterval(async () => {
      if (!ctl.isHost() || ctl.state.live?.phase !== "playing") return;
      try {
        await ctl.callNumber();
      } catch {
        // Ventana abierta o muy pronto: se intenta en el siguiente ciclo.
      }
    }, 3500);
  }
}

function wire() {
  const nameInput = /** @type {HTMLInputElement} */ ($("name"));
  try {
    nameInput.value = localStorage.getItem("bingo-familiar:nombre") ?? "";
  } catch {
    // sin almacenamiento
  }
  const name = () => {
    const n = nameInput.value.trim();
    try {
      localStorage.setItem("bingo-familiar:nombre", n);
    } catch {
      // sin almacenamiento
    }
    return n;
  };
  btn("create").addEventListener("click", () =>
    act(async () => {
      if (!name()) throw new Error("Escribe tu nombre.");
      await ctl.create(name());
    }),
  );
  btn("join").addEventListener("click", () =>
    act(async () => {
      if (!name()) throw new Error("Escribe tu nombre.");
      await ctl.join(/** @type {HTMLInputElement} */ ($("code")).value, name());
    }),
  );
  btn("leave").addEventListener("click", () => act(() => ctl.leave()));
  btn("next").addEventListener("click", () => act(() => ctl.newRound()));
  btn("call").addEventListener("click", () => act(() => ctl.callNumber()));
  btn("end").addEventListener("click", () => act(() => ctl.endRound()));
  btn("auto").addEventListener("click", () => setAuto(!auto));
  $("bigtext").addEventListener("change", (e) => document.body.classList.toggle("big", /** @type {HTMLInputElement} */ (e.target).checked));
  $("voice").addEventListener("change", (e) => (voice = /** @type {HTMLInputElement} */ (e.target).checked));
  const params = new URLSearchParams(location.search);
  const code = params.get("sala");
  if (code) /** @type {HTMLInputElement} */ ($("code")).value = code.toUpperCase().slice(0, 5);
}

try {
  const { auth, db, config } = await initFirebase(window.location);
  const signed = await ensureSignedIn(auth);
  uid = signed.uid;
  const api = createApi({
    functionsUrl: config.emulators.functionsUrl,
    getToken: async () => /** @type {any} */ (auth.currentUser).getIdToken(),
  });
  ctl = createRoomController({ db, uid, api, onChange: render, onEvent });
  /** @type {any} */ (window)._bingo = { ctl, uid };
  wire();
  render();
  try {
    if (await ctl.resume()) toast("Volviste a tu sala.");
  } catch {
    // La sala anterior ya no existe: se muestra la pantalla de inicio.
  }
  render();
  document.body.dataset.ready = "true";
} catch (e) {
  const err = /** @type {Error} */ (e);
  setStatus(`🔴 ${err.message}`, "error", { errorType: err.name });
  $("screen-home").classList.add("hidden");
  console.error("No se pudo iniciar:", err);
}
