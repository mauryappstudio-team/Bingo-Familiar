// Acceso a la sala en Realtime Database. Sin DOM: lo usan la app y las pruebas.
import {
  ErrorSala, FIGURAS_INICIALES, clasificarError, generarCarton, generarCodigo, letraDe, listaCantados, siguienteNumero,
} from './nucleo.js';

const VIGENCIA_MS = 24 * 60 * 60 * 1000;
export const GRACIA_ANFITRION_MS = 60 * 1000;

function conLimite(promesa, ms = 12000) {
  let reloj;
  const limite = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new ErrorSala('sin-red', { code: 'timeout' })), ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

/**
 * @param {{ sdk: object, db: object, uid: string, limiteMs?: number }} opciones
 *   sdk: funciones de firebase/database.
 */
export function crearCliente({ sdk, db, uid, limiteMs = 12000 }) {
  const { ref, get, set, update, remove, onValue, onDisconnect, serverTimestamp } = sdk;
  const en = (ruta) => ref(db, `rooms/${ruta}`);
  const correr = async (promesa) => {
    try { return await conLimite(promesa, limiteMs); } catch (e) { throw clasificarError(e); }
  };
  let desfase = 0;
  onValue(ref(db, '.info/serverTimeOffset'), (s) => { desfase = s.val() ?? 0; });
  const ahora = () => Date.now() + desfase;

  const vencida = (meta) => meta.createdAt < ahora() - VIGENCIA_MS;
  const leerMeta = async (codigo) => (await correr(get(en(`${codigo}/meta`)))).val();
  const yo = (nombre) => ({ name: nombre, joinedAt: serverTimestamp(), online: true, lastSeen: serverTimestamp() });

  async function crear(nombre, nuevoCodigo = generarCodigo) {
    for (let intento = 0; intento < 6; intento++) {
      const codigo = nuevoCodigo();
      const previa = await leerMeta(codigo);
      if (previa && !vencida(previa)) continue; // código ocupado: prueba otro
      const escritura = set(en(codigo), {
        meta: { host: uid, createdAt: serverTimestamp(), state: 'lobby', round: 1, figs: FIGURAS_INICIALES },
        players: { [uid]: yo(nombre) },
      });
      try {
        await correr(escritura);
        return codigo;
      } catch (e) {
        // Si la red vuelve tarde, no dejar una sala huérfana.
        if (e.tipo === 'sin-red') escritura.then(() => remove(en(codigo))).catch(() => {});
        // Las reglas también rechazan si otra persona tomó el código justo antes.
        if (e.tipo === 'permiso') {
          const ahoraMeta = await leerMeta(codigo);
          if (ahoraMeta && ahoraMeta.host !== uid) continue;
        }
        throw e;
      }
    }
    throw new ErrorSala('desconocido', { code: 'sin-codigo-libre' });
  }

  async function unirse(codigo, nombre) {
    const meta = await leerMeta(codigo);
    if (!meta) throw new ErrorSala('no-existe');
    if (vencida(meta)) throw new ErrorSala('vencida');
    try {
      await correr(set(en(`${codigo}/players/${uid}`), yo(nombre)));
    } catch (e) {
      // La sala existe y se pudo leer: el rechazo solo puede deberse a que lo retiraron.
      throw e.tipo === 'permiso' ? new ErrorSala('retirado', { code: e.detalle }) : e;
    }
    return codigo;
  }

  /** Recupera la sala tras recargar. Devuelve false si ya no pertenece a ella. */
  async function retomar(codigo) {
    const meta = await leerMeta(codigo);
    if (!meta || vencida(meta)) return false;
    try {
      const jugador = (await correr(get(en(`${codigo}/players/${uid}`)))).val();
      return Boolean(jugador && !jugador.left);
    } catch (e) {
      if (e.tipo === 'permiso') return false;
      throw e;
    }
  }

  /** Escucha la sala, mantiene la presencia y la rearma en cada reconexión. */
  function abrir(codigo, { alCambiar, alSalir }) {
    let ultima = null;
    let cerrada = false;
    const presencia = { online: true, lastSeen: serverTimestamp() };
    const marcar = () => update(en(`${codigo}/players/${uid}`), presencia).catch(() => {});
    const alDesconectar = onDisconnect(en(`${codigo}/players/${uid}`));

    const terminar = async () => {
      if (cerrada) return;
      detener();
      let tipo = 'retirado';
      try { if (!(await leerMeta(codigo))) tipo = 'cerrada'; } catch { /* se informa como retirado */ }
      alSalir(new ErrorSala(tipo));
    };
    const quitarConexion = onValue(ref(db, '.info/connected'), async (s) => {
      if (!s.val() || cerrada) return;
      await alDesconectar.update({ online: false, lastSeen: serverTimestamp() }).catch(() => {});
      if (!cerrada) marcar();
    });
    const latido = setInterval(marcar, 25000);
    const quitarSala = onValue(en(codigo), (s) => {
      ultima = s.val();
      if (!ultima?.meta) { terminar(); return; }
      if (!cerrada) alCambiar(ultima);
    }, terminar);

    function detener() {
      cerrada = true;
      clearInterval(latido);
      quitarConexion();
      quitarSala();
      alDesconectar.cancel().catch(() => {});
    }

    const ronda = () => `r${ultima.meta.round}`;
    return {
      codigo,
      detener,
      esAnfitrion: () => ultima?.meta.host === uid,
      guardarCarton: (carton = generarCarton()) => correr(set(en(`${codigo}/cards/${ronda()}/${uid}`), carton)),
      guardarFigura: (id, fig) => correr(set(en(`${codigo}/meta/figs/${id}`), fig)),
      iniciar: () => correr(update(en(`${codigo}/meta`), { state: 'playing' })),
      nuevaRonda: () => correr(update(en(`${codigo}/meta`), { state: 'lobby', round: ultima.meta.round + 1 })),
      cantar() {
        const r = ronda();
        const cantados = listaCantados(ultima.calls?.[r]);
        const n = siguienteNumero(cantados);
        if (n === null) return Promise.resolve(null);
        const seq = cantados.length + 1;
        return correr(update(en(codigo), {
          [`calls/${r}/n${n}`]: seq,
          last: { n: `n${n}`, r, seq, at: serverTimestamp() },
        })).then(() => ({ n, letra: letraDe(n) }));
      },
      /** Las reglas del servidor verifican el cartón. Reintenta si justo salió otro número. */
      async reclamar(premio) {
        const r = ronda();
        for (let intento = 0; ; intento++) {
          const seq = (await correr(get(en(`${codigo}/last/seq`)))).val();
          try {
            return await correr(update(en(`${codigo}/winners/${r}/${premio}`), { seq, [`uids/${uid}`]: true }));
          } catch (e) {
            const otros = (await correr(get(en(`${codigo}/winners/${r}/${premio}`)))).val();
            if (otros || e.tipo !== 'permiso' || intento >= 2) throw e;
          }
        }
      },
      retirarJugador: (otro) => correr(set(en(`${codigo}/removed/${otro}`), true)),
      tomarAnfitrion: () => correr(set(en(`${codigo}/meta/host`), uid)),
      puedeTomarAnfitrion() {
        const h = ultima?.players?.[ultima.meta.host];
        return Boolean(ultima) && ultima.meta.host !== uid && (!h || (Boolean(!h.online || h.left) && h.lastSeen < ahora() - GRACIA_ANFITRION_MS));
      },
      async salir() {
        detener();
        await correr(update(en(`${codigo}/players/${uid}`), { left: true, online: false, lastSeen: serverTimestamp() }));
      },
      async cerrarSala() {
        detener();
        await correr(remove(en(codigo)));
      },
    };
  }

  return { uid, crear, unirse, retomar, abrir };
}
