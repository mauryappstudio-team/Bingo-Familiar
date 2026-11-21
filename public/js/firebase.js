// @ts-check
/**
 * Inicialización de Firebase contra Firebase Emulator Suite (desarrollo local).
 *
 * Falla de forma segura: si la configuración no es local o los emuladores no
 * responden, NO inicializa Firebase y lanza un error explicativo. Nunca intenta
 * conectarse a producción como alternativa.
 *
 * El SDK se sirve localmente desde /vendor (sin CDN).
 */
import { initializeApp } from "../vendor/firebase/13.4.0/firebase-app.js";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
} from "../vendor/firebase/13.4.0/firebase-auth.js";
import { connectDatabaseEmulator, getDatabase } from "../vendor/firebase/13.4.0/firebase-database.js";
import { resolveDevConfig } from "./firebase-config.js";

export class EmulatorUnavailableError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "EmulatorUnavailableError";
  }
}

/**
 * Comprueba que un emulador local responda. Cualquier respuesta HTTP cuenta
 * como disponible; un error de red o el tiempo agotado, como no disponible.
 * @param {string} url
 * @param {number} timeoutMs
 */
async function probe(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store", signal: ctrl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{hostname: string, protocol: string}} location
 * @param {{timeoutMs?: number}} [options]
 */
export async function initFirebase(location, options = {}) {
  const config = resolveDevConfig(location); // lanza UnsafeConfigError si no es local
  const timeoutMs = options.timeoutMs ?? 3000;
  const { emulators } = config;

  const [authUp, dbUp] = await Promise.all([
    probe(`${emulators.authUrl}/`, timeoutMs),
    probe(`http://${emulators.databaseHost}:${emulators.databasePort}/.json?ns=${emulators.databaseNamespace}`, timeoutMs),
  ]);
  if (!authUp || !dbUp) {
    const missing = [!authUp && "Authentication (9099)", !dbUp && "Realtime Database (9000)"].filter(Boolean).join(" y ");
    throw new EmulatorUnavailableError(`Emuladores no disponibles: ${missing}. Inicia "npm run emulators".`);
  }

  const app = initializeApp(config.firebaseConfig);
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  connectAuthEmulator(auth, emulators.authUrl, { disableWarnings: true });
  const db = getDatabase(app);
  connectDatabaseEmulator(db, emulators.databaseHost, emulators.databasePort);

  return { app, auth, db, config };
}
