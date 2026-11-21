// @ts-check
/**
 * Verifica que el código de desarrollo no conserve referencias OPERATIVAS a
 * Firebase de producción, ni la clave antigua del anfitrión.
 *
 * Se revisan todos los archivos versionados del cliente, núcleo, scripts y
 * configuración. Se excluyen la documentación (que describe la historia del
 * proyecto) y las pruebas que usan esos valores como casos negativos.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCAN_DIRS = ["public", "shared", "scripts"];
const SCAN_FILES = ["firebase.json", ".firebaserc", "database.rules.json", "package.json", "eslint.config.js", "vitest.config.js", "vitest.emulator.config.js", "vitest.e2e.config.js"];
const TEXT = /\.(js|mjs|json|html|txt|css|ts)$/;

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : TEXT.test(name) ? [p] : [];
  });
}

const files = [
  ...SCAN_DIRS.flatMap((d) => walk(join(ROOT, d))),
  ...SCAN_FILES.map((f) => join(ROOT, f)).filter((f) => {
    try {
      return statSync(f).isFile();
    } catch {
      return false;
    }
  }),
];
const read = (/** @type {string} */ f) => readFileSync(f, "utf8");

describe("sin referencias operativas a producción", () => {
  it("se revisó un conjunto razonable de archivos", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("no aparece el identificador del proyecto real, su apiKey ni su sender id", () => {
    for (const f of files) {
      const t = read(f);
      const rel = relative(ROOT, f);
      expect(t, rel).not.toMatch(/bingo-familiar-a3587/);
      expect(t, rel).not.toMatch(/AIza[0-9A-Za-z_-]{35}/);
      expect(t, rel).not.toMatch(/331325123772/);
    }
  });

  it("no hay URLs a servicios reales de Firebase en el cliente (fuera de la lista de bloqueo)", () => {
    const pattern = /https?:\/\/[a-z0-9.-]*(firebaseio\.com|firebasedatabase\.app|firebaseapp\.com|web\.app|cloudfunctions\.net)/i;
    for (const f of files) {
      if (relative(ROOT, f).startsWith(join("public", "vendor"))) continue; // SDK: cubierto por vendor-firebase --check
      expect(read(f), relative(ROOT, f)).not.toMatch(pattern);
    }
  });

  it("el cliente (public/) no carga el SDK desde el CDN", () => {
    for (const f of files.filter((p) => relative(ROOT, p).startsWith("public"))) {
      expect(read(f), relative(ROOT, f)).not.toMatch(/gstatic\.com\/firebasejs/);
    }
  });

  it("la clave antigua del anfitrión no aparece en ningún archivo revisado", () => {
    // Se compara por hash para no escribir la clave en el repositorio.
    const OLD_KEY_SHA256 = "2e3d349e6ddbfaaf6c84363acb085fe74c9aa013e33350ad3d827ecfad414e60";
    for (const f of files) {
      const tokens = read(f).match(/[A-Za-z0-9]{6,20}/g) ?? [];
      for (const t of tokens) {
        expect(createHash("sha256").update(t).digest("hex"), relative(ROOT, f)).not.toBe(OLD_KEY_SHA256);
      }
    }
    expect(files.some((f) => /HOST_PASSWORD|checkPassword|m-password|host-pwd/.test(read(f)))).toBe(false);
  });
});
