// @ts-check
/**
 * Configuración de Firebase para DESARROLLO LOCAL (Etapa 1B).
 *
 * Esta versión de la app solo puede funcionar con Firebase Emulator Suite y el
 * proyecto demo "demo-bingo-familiar". No contiene ninguna referencia operativa
 * a Firebase de producción y se niega a arrancar si:
 *   - la página no se sirve desde este mismo equipo (localhost / 127.0.0.1 / ::1);
 *   - la configuración apunta a un proyecto que no empieza con "demo-";
 *   - alguna URL apunta a un host que no sea de bucle local.
 *
 * Módulo puro: sin red, sin DOM. Se prueba con Vitest en Node.
 */

export const DEV_PROJECT_ID = "demo-bingo-familiar";
export const AUTH_EMULATOR_PORT = 9099;
export const DATABASE_EMULATOR_PORT = 9000;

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
 * @typedef {object} DevFirebaseConfig
 * @property {{apiKey: string, projectId: string, databaseURL: string, appId: string}} firebaseConfig
 * @property {{host: string, authUrl: string, databaseHost: string, databasePort: number, databaseNamespace: string}} emulators
 */

/**
 * Construye la configuración de desarrollo a partir de la ubicación de la página.
 * @param {{hostname: string, protocol: string}} location
 * @returns {DevFirebaseConfig}
 * @throws {UnsafeConfigError}
 */
export function resolveDevConfig(location) {
  if (!location || !isLoopbackHost(location.hostname)) {
    throw new UnsafeConfigError(
      `Esta versión de desarrollo solo funciona en este equipo (localhost). Host recibido: "${location?.hostname ?? "?"}".`,
    );
  }
  // Siempre IPv4 de bucle local: los emuladores escuchan en 127.0.0.1.
  const host = "127.0.0.1";
  const namespace = `${DEV_PROJECT_ID}-default-rtdb`;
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
  for (const url of [fc.databaseURL, config.emulators?.authUrl]) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new UnsafeConfigError(`URL inválida en la configuración: ${url}`);
    }
    if (parsed.protocol !== "http:" || !isLoopbackHost(parsed.hostname)) {
      throw new UnsafeConfigError(`Solo se permiten emuladores locales por http: ${url}`);
    }
  }
}
