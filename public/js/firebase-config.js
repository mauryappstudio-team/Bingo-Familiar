// @ts-check
/**
 * Configuración de Firebase para DESARROLLO LOCAL (Etapa 1B, red local en 1E).
 *
 * Esta versión de la app solo puede funcionar con Firebase Emulator Suite y el
 * proyecto demo "demo-bingo-familiar". No contiene ninguna referencia operativa
 * a Firebase de producción y se niega a arrancar si:
 *   - la página no se sirve desde este mismo equipo (localhost / 127.0.0.1 / ::1)
 *     o desde una IP privada de red local (10/8, 172.16/12, 192.168/16), que se
 *     usa para la prueba con varios teléfonos en la misma Wi-Fi (sin internet);
 *   - la configuración apunta a un proyecto que no empieza con "demo-";
 *   - alguna URL apunta a un host que no sea de bucle local.
 *
 * Módulo puro: sin red, sin DOM. Se prueba con Vitest en Node.
 */

export const DEV_PROJECT_ID = "demo-bingo-familiar";
export const AUTH_EMULATOR_PORT = 9099;
export const DATABASE_EMULATOR_PORT = 9000;
export const FUNCTIONS_EMULATOR_PORT = 5001;
export const FUNCTIONS_REGION = "us-central1";
/**
 * Espacio de nombres de Realtime Database. Es el mismo que usa el Admin SDK de
 * las Cloud Functions en el emulador (verificado: escriben en `?ns=<proyecto>`);
 * con `-default-rtdb` el cliente leía un espacio distinto al del servidor.
 */
export const DATABASE_NAMESPACE = DEV_PROJECT_ID;

/** Nombres de host permitidos: solo bucle local. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Fragmentos que delatan servicios reales de Firebase o Google Cloud. */
const PRODUCTION_MARKERS = [
  "firebaseio.com",
  "firebasedatabase.app",
  "firebaseapp.com",
  "web.app",
  "googleapis.com",
  "cloudfunctions.net",
  "run.app",
];

export class UnsafeConfigError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "UnsafeConfigError";
  }
}

/**
 * @param {string} hostname
 * @returns {boolean}
 */
export function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname).toLowerCase());
}

/**
 * IPv4 privada de red local (RFC 1918). No acepta IP públicas, 0.0.0.0,
 * enlace local (169.254/16) ni nombres de dominio.
 * @param {string} hostname
 * @returns {boolean}
 */
export function isPrivateLanHost(hostname) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(hostname));
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((x) => x > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** @param {string} hostname */
function isAllowedHost(hostname) {
  return isLoopbackHost(hostname) || isPrivateLanHost(hostname);
}

/**
 * @typedef {object} DevFirebaseConfig
 * @property {{apiKey: string, projectId: string, databaseURL: string, appId: string}} firebaseConfig
 * @property {{host: string, authUrl: string, databaseHost: string, databasePort: number, databaseNamespace: string, functionsUrl: string, lan: boolean}} emulators
 */

/**
 * Construye la configuración de desarrollo a partir de la ubicación de la página.
 * @param {{hostname: string, protocol: string}} location
 * @returns {DevFirebaseConfig}
 * @throws {UnsafeConfigError}
 */
export function resolveDevConfig(location) {
  if (!location || !isAllowedHost(location.hostname)) {
    throw new UnsafeConfigError(
      `Esta versión de desarrollo solo funciona en este equipo (localhost) o en una red local privada. Host recibido: "${location?.hostname ?? "?"}".`,
    );
  }
  // Bucle local: siempre IPv4 (los emuladores escuchan en 127.0.0.1).
  // Red local: el mismo equipo que sirve la página (scripts/juego-local.mjs --lan).
  const lan = isPrivateLanHost(location.hostname);
  const host = lan ? location.hostname : "127.0.0.1";
  const namespace = DATABASE_NAMESPACE;
  const config = {
    firebaseConfig: {
      // Clave ficticia: el emulador de Auth acepta cualquier valor y no existe en producción.
      apiKey: "demo-api-key-solo-emuladores",
      projectId: DEV_PROJECT_ID,
      databaseURL: `http://${host}:${DATABASE_EMULATOR_PORT}?ns=${namespace}`,
      appId: "demo-app-bingo-familiar",
    },
    emulators: {
      host,
      authUrl: `http://${host}:${AUTH_EMULATOR_PORT}`,
      databaseHost: host,
      databasePort: DATABASE_EMULATOR_PORT,
      databaseNamespace: namespace,
      functionsUrl: `http://${host}:${FUNCTIONS_EMULATOR_PORT}/${DEV_PROJECT_ID}/${FUNCTIONS_REGION}`,
      lan,
    },
  };
  assertSafeConfig(config);
  return config;
}

/**
 * Verifica que una configuración solo pueda tocar emuladores locales.
 * @param {DevFirebaseConfig} config
 * @throws {UnsafeConfigError}
 */
export function assertSafeConfig(config) {
  const fc = config?.firebaseConfig;
  if (!fc || typeof fc.projectId !== "string" || !fc.projectId.startsWith("demo-")) {
    throw new UnsafeConfigError("El proyecto debe ser un proyecto demo (prefijo \"demo-\").");
  }
  const serialized = JSON.stringify(config).toLowerCase();
  for (const marker of PRODUCTION_MARKERS) {
    if (serialized.includes(marker)) {
      throw new UnsafeConfigError(`La configuración contiene una referencia a un servicio real (${marker}).`);
    }
  }
  const host = config.emulators?.host;
  if (typeof host !== "string" || !isAllowedHost(host)) {
    throw new UnsafeConfigError(`Host de emuladores no permitido: ${host}`);
  }
  for (const url of [fc.databaseURL, config.emulators?.authUrl, config.emulators?.functionsUrl]) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new UnsafeConfigError(`URL inválida en la configuración: ${url}`);
    }
    // Todas las URL deben ir al mismo equipo de los emuladores (bucle local o IP privada).
    if (parsed.protocol !== "http:" || !isAllowedHost(parsed.hostname) || parsed.hostname !== host) {
      throw new UnsafeConfigError(`Solo se permiten emuladores locales por http: ${url}`);
    }
  }
}
