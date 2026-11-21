// @ts-check
/**
 * Sincroniza el núcleo compartido `shared/bingo-core.js` hacia sus copias.
 *
 * Uso:
 *   node scripts/sync-shared.mjs          → copia la fuente a cada destino
 *   node scripts/sync-shared.mjs --check  → solo verifica (falla si difieren)
 *
 * Firebase despliega únicamente la carpeta `functions/`, y Hosting solo
 * `public/`; por eso el núcleo necesita copias físicas dentro de cada una.
 * La fuente canónica es siempre `shared/`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "shared", "bingo-core.js");

/**
 * Destinos de la copia. `requiresDir` indica una carpeta que debe existir
 * para que el destino aplique (functions/ se crea en la entrega 1C).
 * @type {{ target: string, requiresDir?: string }[]}
 */
const TARGETS = [
  { target: join(ROOT, "public", "js", "shared", "bingo-core.js") },
  { target: join(ROOT, "functions", "shared", "bingo-core.js"), requiresDir: join(ROOT, "functions") },
];

/** @param {Buffer | string} data */
function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

const checkOnly = process.argv.includes("--check");
const source = readFileSync(SOURCE);
const sourceHash = sha256(source);
let failures = 0;

for (const { target, requiresDir } of TARGETS) {
  const rel = relative(ROOT, target);
  if (requiresDir && !existsSync(requiresDir)) {
    console.log(`• ${rel}: omitido (aún no existe ${relative(ROOT, requiresDir)}/)`);
    continue;
  }
  const current = existsSync(target) ? readFileSync(target) : null;
  const same = current !== null && sha256(current) === sourceHash;

  if (checkOnly) {
    if (same) {
      console.log(`✓ ${rel}: idéntico a shared/bingo-core.js`);
    } else {
      console.error(`✗ ${rel}: ${current === null ? "no existe" : "difiere de la fuente"}`);
      failures++;
    }
    continue;
  }

  if (same) {
    console.log(`✓ ${rel}: ya estaba sincronizado`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, source);
    console.log(`→ ${rel}: actualizado`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} copia(s) desincronizada(s). Ejecute: npm run sync-shared`);
  process.exit(1);
}
