// @ts-check
/**
 * Arranque de la app en desarrollo (Etapa 1B).
 *
 * 1. Inicializa Firebase SOLO contra los emuladores locales del proyecto demo.
 * 2. Obtiene (o recupera) la identidad anónima persistente.
 * 3. Expone `window._fb` con la misma forma que usaba el código anterior, para
 *    no reescribir todavía la lógica de juego (eso ocurre en las entregas 1C-1E).
 *
 * Si algo falla, la app queda detenida en un estado seguro con un mensaje claro.
 */
import { get, onValue, push, ref, set, update } from "../vendor/firebase/13.4.0/firebase-database.js";
import { ensureSignedIn, shortUid } from "./auth.js";
import { initFirebase } from "./firebase.js";

/** @type {any} */
const w = window;

/** @param {string} text @param {string} color @param {Record<string, string>} [data] */
function setStatus(text, color, data = {}) {
  const el = document.getElementById("fb-status");
  if (!el) return;
  el.textContent = text;
  el.style.color = color;
  for (const [k, v] of Object.entries(data)) el.dataset[k] = v;
}

try {
  const { auth, db } = await initFirebase(window.location);
  const { uid, isNew } = await ensureSignedIn(auth);
  w._fb = { db, ref, set, get, push, onValue, update, auth, uid };
  w._fbReady = true;
  setStatus(`🟢 Emulador local · jugador ${shortUid(uid)}`, "#22c55e", { state: "ready", uid, newIdentity: String(isNew) });
  document.dispatchEvent(new Event("fb-ready"));
} catch (e) {
  const err = /** @type {Error} */ (e);
  w._fbError = err.message;
  setStatus(`🔴 ${err.message}`, "#f43f5e", { state: "error", errorType: err.name });
  console.error("Firebase no inicializado:", err);
}
