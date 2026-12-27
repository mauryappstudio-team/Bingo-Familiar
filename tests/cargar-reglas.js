// Carga database.rules.json en el emulador. Se hace aquí y no con firebase.json porque
// firebase-tools ignora NO_PROXY y, detrás de un proxy, no alcanza su propio emulador.
import { readFileSync } from 'node:fs';

export const NS = 'demo-bingo-familiar-default-rtdb';
export async function cargarReglas(archivo = '../database.rules.json') {
  const r = await fetch(`http://127.0.0.1:9000/.settings/rules.json?ns=${NS}`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer owner' },
    body: readFileSync(new URL(archivo, import.meta.url), 'utf8'),
  });
  if (!r.ok) throw new Error(`Reglas rechazadas: ${await r.text()}`);
}
