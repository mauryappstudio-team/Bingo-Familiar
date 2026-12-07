// @ts-check
/**
 * Servidor estático mínimo para la demo local (solo 127.0.0.1, sin dependencias).
 * Uso: npm run demo  →  http://127.0.0.1:5173/demo.html
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)), "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png" };

/** @param {number} port */
export function startDemoServer(port = 5173) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = normalize(join(ROOT, decodeURIComponent(url.pathname === "/" ? "/demo.html" : url.pathname)));
    if (!path.startsWith(ROOT + sep) || !existsSync(path) || !statSync(path).isFile()) {
      res.writeHead(404).end("No encontrado");
      return;
    }
    res.writeHead(200, { "Content-Type": /** @type {any} */ (TYPES)[extname(path)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
    createReadStream(path).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 5173);
  await startDemoServer(port);
  console.log(`Demo local: http://127.0.0.1:${port}/demo.html (Ctrl+C para salir)`);
}
