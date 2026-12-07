// @ts-check
/**
 * Servidor de prueba familiar de Bingo Familiar, 100 % local y sin costo.
 *
 * Levanta Firebase Emulator Suite (Auth, Realtime Database y Functions) con el
 * proyecto demo "demo-bingo-familiar", carga las reglas de seguridad en el
 * espacio de nombres que usan las funciones y sirve la app (public/jugar.html).
 * Nunca se conecta a Firebase de producción: el proyecto es "demo-" y todas las
 * direcciones son de bucle local o de la red local privada.
 *
 * Uso:
 *   node scripts/juego-local.mjs                 → solo este computador (127.0.0.1)
 *   node scripts/juego-local.mjs --lan           → teléfonos en la misma Wi-Fi (IP privada)
 *   node scripts/juego-local.mjs --lan --ip 192.168.1.20
 *   node scripts/juego-local.mjs --rapido        → ritmo de prueba (bolas cada 0,3 s; solo emulador)
 *   node scripts/juego-local.mjs --exec "cmd"    → ejecuta cmd con todo arriba y luego apaga
 *
 * En modo --lan los emuladores escuchan SOLO en la IP privada elegida
 * (10/8, 172.16/12 o 192.168/16), nunca en 0.0.0.0 ni en una IP pública, y la
 * interfaz web de los emuladores queda desactivada. No abre puertos en el
 * router: nada queda expuesto a internet.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDemoServer } from "./demo-server.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PROJECT = "demo-bingo-familiar";
const NAMESPACE = PROJECT; // mismo espacio que el Admin SDK de las funciones en el emulador
const CONFIG_FILE = ".firebase.juego.json"; // generado; ignorado por git
const PORTS = { auth: 9099, database: 9000, functions: 5001, app: 5173 };

/** IPv4 privada (RFC 1918). @param {string} ip */
export function isPrivateIPv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((x) => x > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** IP privadas de las interfaces de este equipo, prefiriendo 192.168.x.x (Wi-Fi doméstica). */
export function lanAddresses() {
  /** @type {string[]} */
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && isPrivateIPv4(a.address)) out.push(a.address);
  }
  return out.sort((x, y) => Number(!x.startsWith("192.168.")) - Number(!y.startsWith("192.168.")));
}

/** @param {string[]} argv */
function parseArgs(argv) {
  const opts = { lan: false, ip: "", rapido: false, exec: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--lan") opts.lan = true;
    else if (a === "--rapido") opts.rapido = true;
    else if (a === "--ip") opts.ip = argv[++i] ?? "";
    else if (a === "--exec") opts.exec = argv[++i] ?? "";
    else throw new Error(`Opción desconocida: ${a}`);
  }
  return opts;
}

/** @param {string} host @param {number} port @param {number} timeoutMs */
async function waitPort(host, port, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const ok = await new Promise((resolve) => {
      const s = createConnection({ host, port });
      s.once("connect", () => (s.end(), resolve(true)));
      s.once("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`El puerto ${host}:${port} no respondió a tiempo.`);
}

/**
 * Carga las reglas en el emulador de Database. "Bearer owner" es la credencial
 * fija de administración del emulador (no existe en producción).
 * @param {string} host
 */
async function loadRules(host) {
  const rules = readFileSync(join(ROOT, "database.rules.json"), "utf8");
  const res = await fetch(`http://${host}:${PORTS.database}/.settings/rules.json?ns=${NAMESPACE}`, {
    method: "PUT",
    headers: { Authorization: "Bearer owner" },
    body: rules,
  });
  if (!res.ok) throw new Error(`No se pudieron cargar las reglas (${res.status}).`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let host = "127.0.0.1";
  if (opts.lan) {
    host = opts.ip || lanAddresses()[0] || "";
    if (!isPrivateIPv4(host)) {
      throw new Error(`Se necesita una IP privada de red local (192.168.x.x, 10.x.x.x o 172.16-31.x.x). Recibido: "${host}".`);
    }
  }
  if (!existsSync(join(ROOT, "functions", "node_modules"))) {
    throw new Error('Faltan las dependencias de las funciones. Ejecuta primero: npm ci --prefix functions');
  }

  // Configuración temporal: los mismos emuladores de firebase.json, en el host elegido.
  const base = JSON.parse(readFileSync(join(ROOT, "firebase.json"), "utf8"));
  const config = {
    functions: base.functions,
    emulators: {
      auth: { host, port: PORTS.auth },
      database: { host, port: PORTS.database },
      functions: { host, port: PORTS.functions },
      hub: { host: "127.0.0.1", port: 4400 },
      logging: { host: "127.0.0.1", port: 4500 },
      ui: { enabled: false },
      singleProjectMode: true,
    },
  };
  const configPath = join(ROOT, CONFIG_FILE);
  writeFileSync(configPath, JSON.stringify(config, null, 2));

  const env = { ...process.env };
  if (opts.rapido) env.BINGO_RITMO_PRUEBA = "1";
  const bin = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "firebase.cmd" : "firebase");
  const emu = spawn(bin, ["emulators:start", "--config", CONFIG_FILE, "--project", PROJECT, "--only", "auth,database,functions"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  let log = "";
  emu.stdout.on("data", (d) => (log += d));
  emu.stderr.on("data", (d) => (log += d));
  let exited = false;
  emu.on("exit", () => (exited = true));

  /** @type {import("node:http").Server | null} */
  let server = null;
  const shutdown = async (/** @type {number} */ code) => {
    server?.close();
    if (!exited) {
      emu.kill("SIGINT");
      await new Promise((r) => setTimeout(r, 3000));
      if (!exited) emu.kill("SIGKILL");
    }
    rmSync(configPath, { force: true });
    process.exit(code);
  };
  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  try {
    await waitPort(host, PORTS.database, 90000);
    await waitPort(host, PORTS.auth, 90000);
    await waitPort(host, PORTS.functions, 120000);
    // Las funciones se registran un poco después de abrir el puerto.
    const until = Date.now() + 60000;
    while (!/Loaded functions definitions/.test(log) && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
    await loadRules(host);
  } catch (e) {
    console.error(String(/** @type {Error} */ (e).message));
    console.error(log.slice(-3000));
    await shutdown(1);
    return;
  }
  server = /** @type {any} */ (await startDemoServer(PORTS.app, { host, index: "/jugar.html" }));
  const url = `http://${host}:${PORTS.app}/`;
  console.log(`\nBingo Familiar · prueba local lista${opts.rapido ? " (ritmo de prueba)" : ""}`);
  console.log(`  Abrir en este equipo y en los teléfonos: ${url}`);
  if (opts.lan) console.log("  Los teléfonos deben estar en la MISMA red Wi-Fi. Nada queda expuesto a internet.");
  console.log("  Datos solo de prueba (proyecto demo). Ctrl+C para detener.\n");

  if (opts.exec) {
    const child = spawn(opts.exec, { cwd: ROOT, shell: true, stdio: "inherit", env: { ...process.env, BINGO_APP_URL: url } });
    child.on("exit", (code) => shutdown(code ?? 1));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(String(e?.message ?? e));
    process.exit(1);
  });
}
