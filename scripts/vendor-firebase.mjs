// @ts-check
/**
 * Copia los módulos del SDK de Firebase para navegador desde node_modules a
 * public/vendor/firebase/<versión>/, para servirlos localmente (sin CDN).
 *
 * Uso:
 *   node scripts/vendor-firebase.mjs          → genera/actualiza las copias
 *   node scripts/vendor-firebase.mjs --check  → verifica que las copias versionadas
 *                                               coincidan exactamente con el paquete
 *                                               instalado (detecta alteraciones)
 *
 * Transformaciones (las únicas):
 *  1. Los imports a "https://www.gstatic.com/firebasejs/<versión>/<archivo>"
 *     se reescriben a "./<archivo>".
 *  2. Se elimina el comentario final "sourceMappingURL" (no se copian los .map).
 * El resultado no hace ninguna solicitud al CDN de Google para cargar módulos.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG_DIR = join(ROOT, "node_modules", "firebase");

/** Módulos usados por la app. Se agregarán functions y app-check en entregas posteriores. */
export const MODULES = ["firebase-app.js", "firebase-auth.js", "firebase-database.js"];

const version = JSON.parse(readFileSync(join(PKG_DIR, "package.json"), "utf8")).version;
const OUT_DIR = join(ROOT, "public", "vendor", "firebase", version);
const CDN_PREFIX = `https://www.gstatic.com/firebasejs/${version}/`;

/** @param {string} source */
function transform(source) {
  const rewritten = source.split(CDN_PREFIX).join("./");
  if (/https:\/\/www\.gstatic\.com\/firebasejs\//.test(rewritten.replace(/\/\*[\s\S]*?\*\//g, ""))) {
    throw new Error("Quedó un import al CDN sin reescribir");
  }
  return rewritten.replace(/\n\/\/# sourceMappingURL=\S+\s*$/, "\n");
}

const NOTICE = `Firebase JavaScript SDK ${version}
Copyright Google LLC. Licencia Apache 2.0: https://www.apache.org/licenses/LICENSE-2.0

Archivos copiados desde el paquete npm "firebase@${version}" mediante
scripts/vendor-firebase.mjs. Únicas modificaciones: imports al CDN reescritos a
rutas relativas y eliminación del comentario sourceMappingURL.
No editar a mano: CI verifica que coincidan con el paquete instalado.
`;

/** @param {string | Buffer} d */
const sha = (d) => createHash("sha256").update(d).digest("hex");
const checkOnly = process.argv.includes("--check");
let failures = 0;

/**
 * Declaraciones de tipos: TypeScript prefiere "x.d.ts" sobre "x.js" al resolver
 * un import, así la verificación de tipos usa los tipos oficiales del paquete
 * en lugar de analizar el código minificado.
 * @type {Record<string, string>}
 */
const TYPE_ENTRY = {
  "firebase-app.js": "firebase/app",
  "firebase-auth.js": "firebase/auth",
  "firebase-database.js": "firebase/database",
};

/** @type {Array<[string, string]>} */
const expected = MODULES.map((m) => [m, transform(readFileSync(join(PKG_DIR, m), "utf8"))]);
for (const m of MODULES) {
  expected.push([m.replace(/\.js$/, ".d.ts"), `// Generado por scripts/vendor-firebase.mjs: tipos oficiales de firebase@${version}.\nexport * from "${TYPE_ENTRY[m]}";\n`]);
}
expected.push(["LICENSE-NOTICE.txt", NOTICE]);

for (const [name, content] of expected) {
  const target = join(OUT_DIR, name);
  const rel = relative(ROOT, target);
  const current = existsSync(target) ? readFileSync(target, "utf8") : null;
  const same = current !== null && sha(current) === sha(content);
  if (checkOnly) {
    if (same) console.log(`✓ ${rel}`);
    else {
      console.error(`✗ ${rel}: ${current === null ? "no existe" : "difiere del paquete instalado"}`);
      failures++;
    }
  } else if (!same) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(target, content);
    console.log(`→ ${rel}: actualizado`);
  } else {
    console.log(`✓ ${rel}: sin cambios`);
  }
}

// Archivos extra no esperados dentro de la carpeta de la versión.
if (existsSync(OUT_DIR)) {
  const allowed = new Set(expected.map(([n]) => n));
  for (const f of readdirSync(OUT_DIR)) {
    if (!allowed.has(f)) {
      console.error(`✗ ${relative(ROOT, join(OUT_DIR, f))}: archivo no esperado`);
      failures++;
    }
  }
}

if (failures > 0) {
  console.error(`\n${failures} problema(s). Ejecute: npm run vendor-firebase`);
  process.exit(1);
}
console.log(`SDK de Firebase ${version}: ${checkOnly ? "verificado" : "listo"} en ${relative(ROOT, OUT_DIR)}/`);
