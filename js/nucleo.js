// Lógica pura del bingo: sin DOM, sin Firebase y sin dinero.
export const LETRAS = ['B', 'I', 'N', 'G', 'O'];
export const CENTRO = 12;
export const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // sin I ni O
export const LARGO_CODIGO = 5;
export const MAX_FIG1 = 4;
/** Casillas en orden de columna: índice = columna * 5 + fila. El centro es libre. */
export const CASILLAS = Array.from({ length: 25 }, (_, i) => i).filter((i) => i !== CENTRO);

function azar(max) {
  const tope = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(buf); while (buf[0] >= tope);
  return buf[0] % max;
}

export function generarCodigo() {
  return Array.from({ length: LARGO_CODIGO }, () => ALFABETO[azar(ALFABETO.length)]).join('');
}

export function normalizarCodigo(texto) {
  return String(texto ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, LARGO_CODIGO);
}

export function codigoValido(codigo) {
  return codigo.length === LARGO_CODIGO && [...codigo].every((l) => ALFABETO.includes(l));
}

export function normalizarNombre(texto) {
  return String(texto ?? '').normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 16).trim();
}

export function generarCarton() {
  const carton = {};
  for (let col = 0; col < 5; col++) {
    const bolsa = Array.from({ length: 15 }, (_, i) => col * 15 + 1 + i);
    for (let fila = 0; fila < 5; fila++) {
      const [n] = bolsa.splice(azar(bolsa.length), 1);
      const i = col * 5 + fila;
      if (i !== CENTRO) carton[`c${i}`] = n;
    }
  }
  return carton;
}

export function siguienteNumero(cantados) {
  const usados = new Set(cantados);
  const libres = Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !usados.has(n));
  return libres.length ? libres[azar(libres.length)] : null;
}

export const letraDe = (n) => LETRAS[Math.floor((n - 1) / 15)];

/** calls: { n12: 1, n40: 2 } -> [12, 40] en orden de salida. */
export function listaCantados(calls) {
  return Object.entries(calls ?? {}).sort((a, b) => a[1] - b[1]).map(([k]) => Number(k.slice(1)));
}

export function casillasDe(premio, figs) {
  if (premio === 'll') return CASILLAS;
  return CASILLAS.filter((i) => figs?.[premio]?.cells?.[`c${i}`]);
}

/** Cuántas casillas faltan para completar el premio. */
export function faltan(premio, figs, carton, cantados) {
  const set = cantados instanceof Set ? cantados : new Set(cantados);
  return casillasDe(premio, figs).filter((i) => !set.has(carton?.[`c${i}`])).length;
}

export function figura(nombre, indices) {
  return { name: nombre, cells: Object.fromEntries(indices.filter((i) => i !== CENTRO).map((i) => [`c${i}`, true])) };
}

const f = (pares) => pares.map(([c, r]) => c * 5 + r);
export const PRESETS_1 = {
  'Puntas': f([[0, 0], [4, 0], [0, 4], [4, 4]]),
  'Diagonal': f([[0, 4], [1, 3], [3, 1], [4, 0]]),
  'Esquina': f([[0, 0], [1, 0], [0, 1], [1, 1]]),
  'Rombito': f([[2, 0], [1, 2], [3, 2], [2, 4]]),
  'Mini cruz': f([[2, 1], [1, 2], [3, 2], [2, 3]]),
};
export const PRESETS_2 = {
  'Línea horizontal': f([[0, 2], [1, 2], [3, 2], [4, 2]]),
  'Línea vertical': f([[2, 0], [2, 1], [2, 3], [2, 4]]),
  'Letra L': f([[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4]]),
  'Cruz': f([[2, 0], [2, 1], [2, 3], [2, 4], [0, 2], [1, 2], [3, 2], [4, 2]]),
  'Marco': f([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [0, 1], [0, 2], [0, 3], [4, 1], [4, 2], [4, 3]]),
  'Diamante': f([[2, 0], [1, 1], [3, 1], [0, 2], [4, 2], [1, 3], [3, 3], [2, 4]]),
};
export const FIGURAS_INICIALES = {
  f1: figura('Puntas', PRESETS_1.Puntas),
  f2: figura('Cruz', PRESETS_2.Cruz),
};

/** Marcador recreativo: figuras y bingos ganados por jugador en todas las rondas. */
export function marcador(winners) {
  const total = {};
  for (const ronda of Object.values(winners ?? {})) {
    for (const [premio, datos] of Object.entries(ronda)) {
      for (const uid of Object.keys(datos.uids ?? {})) {
        total[uid] ??= { figuras: 0, bingos: 0 };
        total[uid][premio === 'll' ? 'bingos' : 'figuras']++;
      }
    }
  }
  return total;
}

export class ErrorSala extends Error {
  constructor(tipo, causa) {
    super(MENSAJES[tipo] ?? MENSAJES.desconocido);
    this.tipo = tipo;
    this.detalle = causa?.code ?? causa?.message ?? '';
  }
}

export const MENSAJES = {
  'sin-red': 'No hay conexión con el servidor. Revisa tu WiFi o tus datos móviles e intenta otra vez.',
  'permiso': 'El servidor rechazó la operación por falta de permiso. No es un problema de tu internet: avisa a quien administra el juego.',
  'auth-desactivada': 'El acceso anónimo no está activado en el servidor del juego. No es un problema de tu internet: avisa a quien administra el juego.',
  'pendiente': 'El servidor no alcanzó a confirmar y todavía no sabemos si quedaste dentro de la sala. No hace falta intentarlo de nuevo: apenas responda el servidor entrarás o te diremos qué pasó.',
  'no-existe': 'No existe una sala con ese código. Revisa las letras con quien te invitó.',
  'vencida': 'Esa sala ya venció. Pide que creen una nueva.',
  'retirado': 'El anfitrión te retiró de esta sala.',
  'cerrada': 'El anfitrión cerró la sala.',
  'cuota': 'El servidor llegó a su límite de uso gratuito. Intenta más tarde.',
  'desconocido': 'Ocurrió un error inesperado. Intenta otra vez.',
};

export function clasificarError(e) {
  if (e instanceof ErrorSala) return e;
  const t = `${e?.code ?? ''} ${e?.message ?? ''}`.toLowerCase();
  if (/configuration-not-found|configuration_not_found|operation-not-allowed|admin-restricted/.test(t)) return new ErrorSala('auth-desactivada', e);
  if (/quota|too-many-requests|resource.exhausted/.test(t)) return new ErrorSala('cuota', e);
  if (/permission[_ -]denied/.test(t)) return new ErrorSala('permiso', e);
  if (/network|timeout|disconnect|unavailable|offline/.test(t)) return new ErrorSala('sin-red', e);
  return new ErrorSala('desconocido', e);
}
