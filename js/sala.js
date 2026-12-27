// Acceso a la sala en Realtime Database. Sin DOM: lo usan la app y las pruebas.
import {
  ErrorSala, FIGURAS_INICIALES, clasificarError, generarCarton, generarCodigo, letraDe, listaCantados, siguienteNumero,
} from './nucleo.js';

const VIGENCIA_MS = 24 * 60 * 60 * 1000;
export const GRACIA_ANFITRION_MS = 60 * 1000;

const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });

function conLimite(promesa, ms, alVencer = () => new ErrorSala('sin-red', { code: 'timeout' })) {
  let reloj;
  const limite = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(alVencer()), ms);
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

  /** Lee hasta que el servidor responda: sirve para saber en qué quedó una escritura. */
  async function leerSeguro(ruta) {
    for (;;) {
      try { return (await get(en(ruta))).val(); } catch (e) {
        const error = clasificarError(e);
        if (error.tipo !== 'sin-red') throw error;
        await esperar(1000);
      }
    }
  }

  /**
   * Deja armado en el servidor el aviso de desconexión y lo rearma en cada reconexión.
   * Llamar después de escribir al jugador: el SDK envía las órdenes en el mismo orden.
   */
  function vigilar(codigo, alArmar = () => {}) {
    const aviso = onDisconnect(en(`${codigo}/players/${uid}`));
    let activa = true;
    const quitar = onValue(ref(db, '.info/connected'), async (s) => {
      if (!s.val() || !activa) return;
      await aviso.update({ online: false, lastSeen: serverTimestamp() }).catch(() => {});
      if (activa) alArmar();
    });
    return {
      soltar() { activa = false; quitar(); },
      cancelar: () => aviso.cancel().catch(() => {}),
    };
  }

  /**
   * Ejecuta un ingreso (crear o unirse) con plazo. El SDK no cancela una escritura al vencer el plazo:
   * la reenvía cuando vuelve la red. Por eso, si ya se escribió, no se informa un fracaso sino un
   * error «pendiente» con:
   *   codigo, resultado (promesa con el código o el error definitivo) y cancelar().
   */
  async function ingresar(proceso) {
    const op = { codigo: null, cancelada: false, deshacer: null, vigia: null };
    const resultado = proceso(op).then((codigo) => {
      op.vigia?.soltar();
      return codigo;
    }, (e) => {
      op.vigia?.soltar();
      op.vigia?.cancelar();
      throw clasificarError(e);
    });
    const plazo = Symbol('plazo');
    try {
      return await conLimite(resultado, limiteMs, () => plazo);
    } catch (e) {
      if (e !== plazo) throw e;
      resultado.catch(() => {});
      if (!op.deshacer) { // no se alcanzó a escribir nada: el fracaso es definitivo
        op.cancelada = true;
        throw new ErrorSala('sin-red', { code: 'timeout' });
      }
      throw Object.assign(new ErrorSala('pendiente'), {
        codigo: op.codigo,
        resultado,
        /** Se cumple cuando el servidor confirma que no quedó rastro del ingreso. */
        async cancelar() {
          op.cancelada = true;
          op.vigia.soltar();
          // Va detrás de la escritura pendiente. Si aquella fue rechazada, esta también: no hay nada que deshacer.
          await op.deshacer?.().catch(() => {});
          await op.vigia.cancelar();
        },
      });
    }
  }
  const seguir = (op) => { if (op.cancelada) throw new ErrorSala('sin-red', { code: 'cancelado' }); };

  /** alEscribir(codigo) avisa justo antes de escribir, para poder recuperar la sala al recargar. */
  const crear = (nombre, nuevoCodigo = generarCodigo, alEscribir = () => {}) => ingresar(async (op) => {
    for (let intento = 0; intento < 6; intento++) {
      const codigo = nuevoCodigo();
      const previa = (await get(en(`${codigo}/meta`))).val();
      seguir(op);
      if (previa && !vencida(previa)) continue; // código ocupado: prueba otro
      op.codigo = codigo;
      op.deshacer = () => remove(en(codigo));
      alEscribir(codigo);
      const escritura = set(en(codigo), {
        meta: { host: uid, createdAt: serverTimestamp(), state: 'lobby', round: 1, figs: FIGURAS_INICIALES },
        players: { [uid]: yo(nombre) },
      });
      op.vigia = vigilar(codigo);
      try {
        await escritura;
        return codigo;
      } catch (e) {
        if (clasificarError(e).tipo !== 'permiso') throw e;
        const actual = await leerSeguro(`${codigo}/meta`);
        // Se creó, pero la confirmación se perdió y el reenvío chocó con la propia sala.
        if (actual?.host === uid && !vencida(actual)) return codigo;
        op.vigia.soltar();
        op.vigia.cancelar();
        seguir(op);
        // Otra persona tomó el código justo antes: prueba otro. Si no hay sala, el rechazo es de las reglas.
        if (!actual || actual.host === uid) throw e;
        op.deshacer = null;
      }
    }
    throw new ErrorSala('desconocido', { code: 'sin-codigo-libre' });
  });

  const unirse = (codigo, nombre, alEscribir = () => {}) => ingresar(async (op) => {
    const meta = (await get(en(`${codigo}/meta`))).val();
    seguir(op);
    if (!meta) throw new ErrorSala('no-existe');
    if (vencida(meta)) throw new ErrorSala('vencida');
    op.codigo = codigo;
    op.deshacer = () => marcarSalida(codigo);
    alEscribir(codigo);
    const escritura = set(en(`${codigo}/players/${uid}`), yo(nombre));
    op.vigia = vigilar(codigo);
    try {
      await escritura;
    } catch (e) {
      const error = clasificarError(e);
      if (error.tipo !== 'permiso') throw error;
      // O cerraron la sala mientras tanto, o el anfitrión retiró a esta persona.
      throw new ErrorSala(await leerSeguro(`${codigo}/meta`) ? 'retirado' : 'cerrada', { code: error.detalle });
    }
    return codigo;
  });
  const marcarSalida = (codigo) => update(en(`${codigo}/players/${uid}`), { left: true, online: false, lastSeen: serverTimestamp() });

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

    const terminar = async () => {
      if (cerrada) return;
      detener();
      let tipo = 'retirado';
      try { if (!(await leerMeta(codigo))) tipo = 'cerrada'; } catch (e) { if (e.tipo === 'sin-red') tipo = 'sin-red'; }
      alSalir(new ErrorSala(tipo));
    };
    const vigia = vigilar(codigo, marcar);
    const latido = setInterval(marcar, 25000);
    const quitarSala = onValue(en(codigo), (s) => {
      ultima = s.val();
      if (!ultima?.meta) { terminar(); return; }
      if (!cerrada) alCambiar(ultima);
    }, terminar);

    function parar() {
      cerrada = true;
      clearInterval(latido);
      vigia.soltar();
      quitarSala();
    }
    function detener() {
      if (cerrada) return;
      parar();
      vigia.cancelar();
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
        parar();
        // Primero la salida y después se quita el aviso: si la red cae en medio, no queda «En línea».
        const salida = marcarSalida(codigo);
        vigia.cancelar();
        await correr(salida);
      },
      async cerrarSala() {
        detener();
        await correr(remove(en(codigo)));
      },
    };
  }

  return { uid, crear, unirse, retomar, abrir };
}
