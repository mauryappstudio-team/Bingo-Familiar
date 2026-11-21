// @ts-check
/**
 * Verificaciones estáticas de la estructura del proyecto (entrega 1A).
 * Protegen contra configuraciones peligrosas: apuntar los emuladores a
 * producción, publicar carpetas equivocadas o abrir la base de datos.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** @param {string} rel */
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));

describe("estructura de Hosting", () => {
  it("los archivos web viven en public/", () => {
    for (const f of ["index.html", "manifest.json", "icon.png", "icon-512.png"]) {
      expect(existsSync(join(ROOT, "public", f)), `public/${f}`).toBe(true);
      expect(existsSync(join(ROOT, f)), `${f} no debe quedar en la raíz`).toBe(false);
    }
  });

  it("firebase.json publica la carpeta public/", () => {
    expect(readJson("firebase.json").hosting.public).toBe("public");
  });

  it("el manifest sigue enlazando íconos existentes", () => {
    const manifest = readJson("public/manifest.json");
    for (const icon of manifest.icons) {
      expect(existsSync(join(ROOT, "public", icon.src)), icon.src).toBe(true);
    }
  });

  it("la copia del núcleo compartido está publicada para el cliente", () => {
    expect(existsSync(join(ROOT, "public", "js", "shared", "bingo-core.js"))).toBe(true);
  });
});

describe("protección de producción", () => {
  it("el proyecto por defecto es un proyecto demo (no toca recursos reales)", () => {
    const rc = readJson(".firebaserc");
    expect(rc.projects.default).toMatch(/^demo-/);
    expect(JSON.stringify(rc)).not.toContain("bingo-familiar-a3587");
  });

  it("los scripts de emuladores fuerzan el proyecto demo", () => {
    const pkg = readJson("package.json");
    expect(pkg.scripts.emulators).toContain("--project demo-bingo-familiar");
    expect(pkg.scripts["test:emulators"]).toContain("--project demo-bingo-familiar");
  });

  it("ningún script de npm despliega", () => {
    const pkg = readJson("package.json");
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      expect(cmd, `script "${name}"`).not.toMatch(/\bdeploy\b/);
    }
  });

  it("los emuladores escuchan solo en 127.0.0.1", () => {
    const { emulators } = readJson("firebase.json");
    for (const [name, cfg] of Object.entries(emulators)) {
      if (cfg && typeof cfg === "object" && "host" in cfg) {
        expect(cfg.host, `emulador ${name}`).toBe("127.0.0.1");
      }
    }
  });

  it("las reglas niegan todo en la raíz (el detalle se prueba en reglas-estaticas y tests/rules)", () => {
    const { rules } = readJson("database.rules.json");
    expect(rules[".read"]).toBe(false);
    expect(rules[".write"]).toBe(false);
  });
});

describe("workflow de GitHub Actions", () => {
  const wf = readFileSync(join(ROOT, ".github", "workflows", "tests.yml"), "utf8");
  // Solo las líneas ejecutables (sin comentarios).
  const code = wf
    .split("\n")
    .map((l) => l.replace(/\s+#.*$/, ""))
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

  it("no despliega ni publica", () => {
    expect(code).not.toMatch(/deploy|hosting:channel|gh-pages|pages|publish/i);
  });

  it("no usa secretos ni tokens", () => {
    expect(code).not.toMatch(/secrets\.|GITHUB_TOKEN|FIREBASE_TOKEN|GOOGLE_APPLICATION_CREDENTIALS/);
  });

  it("solo tiene permisos de lectura del código", () => {
    const perms = [...code.matchAll(/^\s*(contents|actions|pages|id-token|deployments|packages|pull-requests|issues|statuses|checks):\s*(\S+)/gm)];
    expect(perms.length).toBeGreaterThan(0);
    for (const [, scope, level] of perms) {
      expect(`${scope}: ${level}`).toBe("contents: read");
    }
  });

  it("no se ejecuta en pushes a main", () => {
    expect(code).toMatch(/branches:\s*\["develop\/\*\*"\]/);
    expect(code).not.toMatch(/branches:.*\bmain\b/);
  });

  it("fija cada acción por hash de commit completo", () => {
    const uses = [...code.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/);
  });

  it("no guarda credenciales en el checkout", () => {
    const checkouts = (code.match(/actions\/checkout@/g) ?? []).length;
    const noPersist = (code.match(/persist-credentials:\s*false/g) ?? []).length;
    expect(noPersist).toBe(checkouts);
  });
});

describe("modelo recreativo", () => {
  it("el núcleo compartido no menciona mecánicas de dinero", () => {
    const core = readFileSync(join(ROOT, "shared", "bingo-core.js"), "utf8");
    expect(core).not.toMatch(/apuesta|saldo|pozo|recarga/i);
  });
});
