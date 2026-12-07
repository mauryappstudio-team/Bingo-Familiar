// @ts-check
/**
 * Sincroniza el núcleo compartido (`shared/bingo-core.js` y `shared/bingo-engine.js`) hacia sus copias.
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
/** Archivos del núcleo compartido (fuente canónica en shared/). */
const FILES = ["bingo-core.js", "bingo-engine.js"];

/**
 * Destinos de la copia. `requiresDir` indica una carpeta que debe existir
 * para que el destino aplique.
 * @type {{ source: string, target: string, requiresDir?: string }[]}
 */
const TARGETS = FILES.flatMap((file) => [
  { source: join(ROOT, "shared", file), target: join(ROOT, "public", "js", "shared", file) },
  { source: join(ROOT, "shared", file), target: join(ROOT, "functions", "shared", file), requiresDir: join(ROOT, "functions") },
]);

/** @param {Buffer | string} data */
function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

const checkOnly = process.argv.includes("--check");
let failures = 0;

for (const { source: sourcePath, target, requiresDir } of TARGETS) {
  const source = readFileSync(sourcePath);
  const sourceHash = sha256(source);
  const srcRel = relative(ROOT, sourcePath);
  const rel = relative(ROOT, target);
  if (requiresDir && !existsSync(requiresDir)) {
    console.log(`• ${rel}: omitido (aún no existe ${relative(ROOT, requiresDir)}/)`);
    continue;
  }
  const current = existsSync(target) ? readFileSync(target) : null;
  const same = current !== null && sha256(current) === sourceHash;

  if (checkOnly) {
    if (same) {
      console.log(`✓ ${rel}: idéntico a ${srcRel}`);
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
