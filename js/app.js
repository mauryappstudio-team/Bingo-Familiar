import { initializeApp } from '../vendor/firebase/13.4.0/firebase-app.js';
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, signInAnonymously } from '../vendor/firebase/13.4.0/firebase-auth.js';
import * as sdk from '../vendor/firebase/13.4.0/firebase-database.js';
import { elegirConfig } from './firebase-config.js';
import { crearCliente } from './sala.js';
import * as n from './nucleo.js';

const $ = (id) => document.getElementById(id);
const COLORES = ['#ff6b8d', '#ff9d45', '#ffd34d', '#4be397', '#5cc3ff'];
const memoria = {
  leer(k) { try { return JSON.parse(localStorage.getItem(`bingo.${k}`)); } catch { return null; } },
  guardar(k, v) { try { localStorage.setItem(`bingo.${k}`, JSON.stringify(v)); } catch { /* modo privado */ } },
  borrar(k) { try { localStorage.removeItem(`bingo.${k}`); } catch { /* modo privado */ } },
};

/** Crea elementos con texto plano: nunca se interpreta HTML de otros jugadores. */
function el(etiqueta, props = {}, ...hijos) {
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'clase') e.className = v;
    else if (k === 'alTocar') e.addEventListener('click', v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...hijos.filter((h) => h != null));
  return e;
}

// ── Conexión ────────────────────────────────────────────
const { emulador, config } = elegirConfig(location);
const app = initializeApp(config);
const db = sdk.getDatabase(app);
// Sin ventanas emergentes de Google: solo ingreso anónimo, recordado en el dispositivo.
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
if (emulador) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });

const ESTADOS = {
  conectando: 'Conectando…',
  conectado: 'Conectado',
  'sin-red': 'Sin conexión. Reintentando…',
};
let conectado = false;
let huboConexion = false;
function pintarConexion(estado, texto = ESTADOS[estado]) {
  $('conexion').dataset.estado = estado;
  $('conexion').textContent = texto;
}
let clientePromesa = null;
/** Entra de forma anónima una sola vez; si falla, el próximo intento vuelve a probar. */
function obtenerCliente() {
  clientePromesa ??= (async () => {
    try {
      await auth.authStateReady();
      const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
      return crearCliente({ sdk, db, uid: user.uid });
    } catch (e) {
      clientePromesa = null;
      const error = n.clasificarError(e);
      pintarConexion(error.tipo === 'sin-red' ? 'sin-red' : 'error', error.tipo === 'sin-red' ? undefined : 'El servidor no acepta el ingreso');
      throw error;
    }
  })();
  return clientePromesa;
}
sdk.onValue(sdk.ref(db, '.info/connected'), async (s) => {
  conectado = s.val() === true;
  if (conectado) {
    huboConexion = true;
    // «Conectado» exige servidor alcanzable y sesión iniciada, no solo el SDK cargado.
    await obtenerCliente().then(() => conectado && pintarConexion('conectado'), () => {});
  } else pintarConexion(huboConexion || !navigator.onLine ? 'sin-red' : 'conectando');
});
setTimeout(() => { if (!huboConexion) pintarConexion('sin-red'); }, 10000);

// ── Sonido ──────────────────────────────────────────────
let sonido = memoria.leer('sonido') ?? true;
let audio = null;
function tonos(frecuencias, paso = 0.15) {
  if (!sonido) return;
  try {
    audio ??= new AudioContext();
    audio.resume();
    frecuencias.forEach((f, i) => {
      const o = audio.createOscillator(); const g = audio.createGain();
      const t = audio.currentTime + i * paso;
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.2, t); g.gain.linearRampToValueAtTime(0, t + 0.4);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.45);
    });
  } catch { /* sin audio */ }
}
function decir(texto) {
  $('voz').textContent = texto;
  if (!sonido || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = 'es-CL'; u.rate = 0.85;
  const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith('es'));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
function pintarSonido() {
  $('b-sonido').textContent = sonido ? '🔊' : '🔇';
  $('b-sonido').setAttribute('aria-pressed', sonido);
}
$('b-sonido').onclick = () => { sonido = !sonido; memoria.guardar('sonido', sonido); if (!sonido) speechSynthesis?.cancel(); pintarSonido(); };
pintarSonido();

// ── Estado de la sala ───────────────────────────────────
let cliente = null;
let sesion = null;
let sala = null;
let previo = { cantados: null, ganados: null, ronda: null };
let marcas = new Set();
let modo = memoria.leer('modo') ?? 'auto';
let auto = false;
let relojAuto = null;
let pausaHasta = 0;
let pidiendoCarton = null;

const ronda = () => `r${sala.meta.round}`;
const miCarton = () => sala.cards?.[ronda()]?.[cliente.uid];
const ganadoresRonda = () => sala.winners?.[ronda()] ?? {};
const nombreDe = (uid) => sala.players?.[uid]?.name ?? 'Jugador';
const nombrePremio = (p) => (p === 'll' ? 'Cartón completo' : sala.meta.figs[p].name);
const lista = (uids) => new Intl.ListFormat('es').format(uids.map(nombreDe));
const activos = () => Object.entries(sala.players).filter(([uid, j]) => !j.left && !sala.removed?.[uid]).sort((a, b) => a[1].joinedAt - b[1].joinedAt);

function mostrarError(id, e) {
  const err = n.clasificarError(e);
  if (err.tipo === 'desconocido') console.error(e);
  $(id).textContent = err.detalle ? `${err.message} (código: ${err.detalle})` : err.message;
}
/** Ejecuta una acción del usuario bloqueando el botón y mostrando el error real. */
async function accion(boton, donde, tarea) {
  if (boton?.disabled) return;
  if (boton) boton.disabled = true;
  $(donde).textContent = '';
  try { await tarea(); } catch (e) { mostrarError(donde, e); } finally { if (boton) boton.disabled = false; if (sala) pintar(); }
}

// ── Inicio ──────────────────────────────────────────────
function leerNombre() {
  const nombre = n.normalizarNombre($('nombre').value);
  if (!nombre) { $('inicio-error').textContent = 'Escribe tu nombre.'; $('nombre').focus(); return null; }
  memoria.guardar('nombre', nombre);
  return nombre;
}
/** Crear o unirse, uno a la vez. Un ingreso sin confirmar no se da por fracasado ni se puede repetir. */
let ingresando = false;
async function ingresar(tarea) {
  if (ingresando) return;
  ingresando = true;
  const botones = ['b-unirse', 'b-crear', 'b-retomar'].map($);
  botones.forEach((b) => { b.disabled = true; });
  $('inicio-error').textContent = '';
  const olvidar = () => { if (memoria.leer('sala') === escrito && !sesion) memoria.borrar('sala'); };
  let escrito = null;
  try {
    cliente = await obtenerCliente();
    let codigo;
    try {
      codigo = await tarea((c) => { escrito = c; memoria.guardar('sala', c); });
    } catch (e) {
      if (e.tipo !== 'pendiente') throw e;
      codigo = await esperarConfirmacion(e);
      // La sala queda anotada hasta que el servidor confirme la cancelación: al recargar se comprueba.
      if (!codigo) e.cancelar().then(olvidar);
    }
    if (codigo) await entrar(codigo);
  } catch (e) {
    if (escrito) olvidar();
    mostrarError('inicio-error', e);
  } finally {
    ingresando = false;
    botones.forEach((b) => { b.disabled = false; });
  }
}
/** Devuelve el código si el ingreso se confirmó o null si la persona lo canceló. */
async function esperarConfirmacion({ codigo, message, resultado }) {
  $('pendiente-texto').textContent = `Sala ${codigo}. ${message}`;
  $('pendiente').hidden = false;
  const cancelado = new Promise((r) => { $('b-cancelar').onclick = () => r(null); });
  try { return await Promise.race([resultado, cancelado]); } finally { $('pendiente').hidden = true; }
}
async function entrar(codigo) {
  memoria.guardar('sala', codigo);
  const url = new URL(location.href);
  url.searchParams.set('sala', codigo);
  history.replaceState(null, '', url);
  sala = null;
  previo = { cantados: null, ganados: null, ronda: null };
  pararAuto();
  sesion = cliente.abrir(codigo, { alCambiar: actualizar, alSalir: (e) => volver(e.message, e.tipo === 'sin-red') });
}
/** conservar: no se sabe si la sala sigue; queda el botón para volver. */
function volver(mensaje = '', conservar = false) {
  const codigo = sesion?.codigo;
  sesion?.detener();
  sesion = null; sala = null;
  pararAuto();
  soltarPantalla();
  if (!conservar) memoria.borrar('sala');
  const url = new URL(location.href);
  url.searchParams.delete('sala');
  history.replaceState(null, '', url);
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('p-sala').hidden = true; $('p-inicio').hidden = false; $('b-retomar').hidden = true;
  if (conservar) ofrecerVuelta(codigo);
  $('inicio-error').textContent = mensaje;
}
$('b-crear').onclick = () => {
  const nombre = leerNombre();
  if (nombre) ingresar((anotar) => cliente.crear(nombre, undefined, anotar));
};
$('f-inicio').onsubmit = (ev) => {
  ev.preventDefault();
  const nombre = leerNombre();
  if (!nombre) return;
  const codigo = n.normalizarCodigo($('codigo').value);
  if (!n.codigoValido(codigo)) { $('inicio-error').textContent = `El código tiene ${n.LARGO_CODIGO} letras.`; $('codigo').focus(); return; }
  ingresar((anotar) => cliente.unirse(codigo, nombre, anotar));
};

async function retomar(codigo) {
  if (await cliente.retomar(codigo)) return codigo;
  memoria.borrar('sala');
  $('b-retomar').hidden = true;
  $('codigo').value ||= codigo;
  $('inicio-error').textContent = `Ya no estás en la sala ${codigo}. Si sigue abierta, puedes unirte de nuevo.`;
  return null;
}
function ofrecerVuelta(codigo) {
  $('b-retomar').textContent = `Volver a la sala ${codigo}`;
  $('b-retomar').hidden = false;
  $('b-retomar').onclick = () => ingresar(() => retomar(codigo));
}
$('nombre').value = memoria.leer('nombre') ?? '';
const invitacion = n.normalizarCodigo(new URLSearchParams(location.search).get('sala'));
$('codigo').value = invitacion;
const guardada = memoria.leer('sala');
if (guardada && (!invitacion || invitacion === guardada)) {
  ofrecerVuelta(guardada);
  ingresar(() => retomar(guardada));
}

// ── Actualización ───────────────────────────────────────
const claveMarcas = () => `marcas.${sesion.codigo}.${ronda()}`;
function actualizar(nueva) {
  const primera = sala === null;
  sala = nueva;
  const r = ronda();
  if (previo.ronda !== r) {
    previo = { cantados: null, ganados: null, ronda: r };
    marcas = new Set(memoria.leer(claveMarcas()) ?? []);
    if (!primera) $('d-fiesta').close();
    pararAuto();
  }
  const cantados = n.listaCantados(sala.calls?.[r]);
  if (previo.cantados !== null && cantados.length > previo.cantados) {
    const ultimo = cantados.at(-1);
    tonos([880]);
    decir(`${n.letraDe(ultimo)}, ${ultimo}`);
    $('bola').classList.remove('nueva'); void $('bola').offsetWidth; $('bola').classList.add('nueva');
  }
  previo.cantados = cantados.length;

  const ganados = Object.entries(ganadoresRonda()).flatMap(([p, d]) => Object.keys(d.uids ?? {}).map((u) => `${p}/${u}`));
  const nuevos = previo.ganados === null ? [] : ganados.filter((g) => !previo.ganados.includes(g));
  previo.ganados = ganados;

  // Reparte cartón si aún no empieza la ronda.
  if (!miCarton() && !cantados.length && pidiendoCarton !== r) {
    pidiendoCarton = r;
    sesion.guardarCarton().catch((e) => mostrarError('s-error', e)).finally(() => { pidiendoCarton = null; });
  }
  if (!sesion.esAnfitrion()) pararAuto();
  if ($('p-sala').hidden) { $('p-inicio').hidden = true; $('p-sala').hidden = false; mantenerPantalla(); }
  pintar();
  if (nuevos.length) festejar(nuevos.at(-1).split('/')[0]);
}

function festejar(premio) {
  pausaHasta = Date.now() + 7000;
  const uids = Object.keys(ganadoresRonda()[premio].uids);
  const bingo = premio === 'll';
  $('fiesta-titulo').textContent = bingo ? '¡BINGO!' : '¡Figura completa!';
  $('fiesta-texto').textContent = `${lista(uids)}: ${nombrePremio(premio)}`;
  $('b-ronda').hidden = !(bingo && sesion.esAnfitrion());
  tonos([523, 659, 784, 1046]);
  decir(`${bingo ? 'Bingo' : nombrePremio(premio)} de ${lista(uids)}`);
  if (!$('d-fiesta').open) $('d-fiesta').showModal();
}
$('b-fiesta').onclick = () => $('d-fiesta').close();
$('b-ronda').onclick = () => accion($('b-ronda'), 's-error', async () => { $('d-fiesta').close(); await sesion.nuevaRonda(); });

// ── Pintado ─────────────────────────────────────────────
function pintar() {
  const anfitrion = sesion.esAnfitrion();
  const jugando = sala.meta.state === 'playing';
  const cantados = n.listaCantados(sala.calls?.[ronda()]);
  const terminado = Boolean(ganadoresRonda().ll);
  $('s-codigo').textContent = sesion.codigo;
  $('e-codigo').textContent = sesion.codigo;
  $('s-ronda').textContent = `Ronda ${sala.meta.round}`;
  $('aviso-anfitrion').hidden = !sesion.puedeTomarAnfitrion();
  $('espera').hidden = jugando;
  $('tablero').hidden = !jugando;
  $('b-iniciar').hidden = !anfitrion;
  $('e-espera').hidden = anfitrion;
  $('b-whatsapp').href = `https://wa.me/?text=${encodeURIComponent(textoInvitacion())}`;

  $('control').hidden = !anfitrion;
  $('b-cantar').textContent = terminado ? 'Nueva ronda' : 'Cantar número';
  $('auto').checked = auto;
  $('auto').disabled = terminado;
  const ultimo = cantados.at(-1);
  $('bola-num').textContent = ultimo ?? '–';
  $('bola-letra').textContent = ultimo ? n.letraDe(ultimo) : '';
  $('bola').style.setProperty('--color', ultimo ? COLORES[n.LETRAS.indexOf(n.letraDe(ultimo))] : '');
  $('ultimos').textContent = cantados.length > 1 ? `Antes: ${cantados.slice(-6, -1).reverse().join(' · ')}` : '';
  $('cuenta').textContent = cantados.length;
  const set = new Set(cantados);
  $('cantados').replaceChildren(...Array.from({ length: 75 }, (_, i) => el('span', { clase: set.has(i + 1) ? 'si' : '' }, String(i + 1))));

  pintarCarton(set);
  pintarPremios(set, jugando);
  pintarFiguras(anfitrion && !jugando);
  pintarJugadores(anfitrion, set);
}

const marcada = (num, set) => set.has(num) && (modo === 'auto' || marcas.has(num));
function pintarCarton(set) {
  const carton = miCarton();
  $('carton').hidden = !carton;
  $('sin-carton').hidden = Boolean(carton) || !set.size;
  $('b-otro').hidden = !carton || set.size > 0;
  if (!carton) return;
  const foco = document.activeElement?.dataset?.num;
  const celdas = n.LETRAS.map((l, i) => el('span', { clase: 'letra', style: `color:${COLORES[i]}`, 'aria-hidden': 'true' }, l));
  for (let fila = 0; fila < 5; fila++) {
    for (let col = 0; col < 5; col++) {
      const i = col * 5 + fila;
      if (i === n.CENTRO) { celdas.push(el('span', { clase: 'libre marcada', role: 'img', 'aria-label': 'Casilla libre' }, '★')); continue; }
      const num = carton[`c${i}`];
      const m = marcada(num, set);
      const pista = modo === 'manual' && set.has(num) && !m;
      celdas.push(el('button', {
        type: 'button', 'data-num': num, clase: m ? 'marcada' : pista ? 'pista' : '', 'aria-pressed': String(m),
        'aria-label': `${n.LETRAS[col]} ${num}${pista ? ', ya salió' : ''}`, alTocar: () => tocar(num, set),
      }, String(num)));
    }
  }
  $('carton').replaceChildren(...celdas);
  if (foco) $('carton').querySelector(`[data-num="${foco}"]`)?.focus();
}
function tocar(num, set) {
  if (modo === 'auto') return;
  if (!set.has(num)) { $('voz').textContent = `El ${num} todavía no sale`; tonos([180]); return; }
  if (marcas.has(num)) marcas.delete(num); else marcas.add(num);
  memoria.guardar(claveMarcas(), [...marcas]);
  pintar();
}

function pintarPremios(set, jugando) {
  const carton = miCarton();
  if (!jugando || !carton) { $('premios').replaceChildren(); return; }
  const marcadas = new Set([...set].filter((x) => marcada(x, set)));
  $('premios').replaceChildren(...['f1', 'f2', 'll'].map((p) => {
    const ganaron = Object.keys(ganadoresRonda()[p]?.uids ?? {});
    const empate = ganaron.length > 0 && ganadoresRonda()[p].seq === set.size && !ganaron.includes(cliente.uid) && n.faltan(p, sala.meta.figs, carton, marcadas) === 0;
    if (ganaron.length && !empate) return el('p', { clase: 'premio-cerrado', 'data-premio': p }, `🏆 ${nombrePremio(p)}: ${lista(ganaron)}`);
    const f = n.faltan(p, sala.meta.figs, carton, marcadas);
    const b = el('button', { type: 'button', clase: `btn ${f ? 'suave' : 'verde'}`, disabled: f > 0, 'data-premio': p },
      f ? `${nombrePremio(p)}: ${f === 1 ? 'falta 1' : `faltan ${f}`}` : `¡Cantar ${nombrePremio(p)}!`);
    b.onclick = () => accion(b, 's-error', () => sesion.reclamar(p));
    return b;
  }));
}

function grilla(cells, clase = '') {
  const g = el('div', { clase: `mini-grilla ${clase}`, 'aria-hidden': 'true' });
  for (let fila = 0; fila < 5; fila++) {
    for (let col = 0; col < 5; col++) {
      const i = col * 5 + fila;
      g.append(el('span', { clase: i === n.CENTRO ? 'centro-libre' : cells[`c${i}`] ? 'si' : '' }));
    }
  }
  return g;
}
const TODAS = Object.fromEntries(n.CASILLAS.map((i) => [`c${i}`, true]));
function pintarFiguras(editable) {
  $('figuras').replaceChildren(...['f1', 'f2', 'll'].map((p) => el('div', { clase: 'panel' },
    el('h2', {}, nombrePremio(p)), grilla(p === 'll' ? TODAS : sala.meta.figs[p].cells))));
  $('editor').hidden = !sesion.esAnfitrion();
  $('editor-nota').hidden = editable;
  $('editor-cuerpo').hidden = !editable;
}

function pintarJugadores(anfitrion) {
  const puntos = n.marcador(sala.winners);
  $('t-jugadores').textContent = `Jugadores (${activos().length})`;
  $('jugadores').replaceChildren(...activos().map(([uid, j]) => {
    const t = puntos[uid] ?? { figuras: 0, bingos: 0 };
    const conCarton = Boolean(sala.cards?.[ronda()]?.[uid]);
    return el('li', { clase: 'panel fila', 'data-uid': uid },
      el('span', { clase: 'avatar', 'aria-hidden': 'true' }, [...j.name][0].toUpperCase()),
      el('div', { clase: 'datos' },
        el('strong', {}, `${j.name}${uid === cliente.uid ? ' (tú)' : ''}${uid === sala.meta.host ? ' 👑 anfitrión' : ''}`),
        el('small', {}, `${j.online ? 'En línea' : 'Desconectado'} · ${conCarton ? 'con cartón' : 'mirando'}`),
        el('small', {}, `Bingos: ${t.bingos} · Figuras: ${t.figuras}`)),
      anfitrion && uid !== cliente.uid
        ? el('button', { type: 'button', clase: 'btn mini suave', 'aria-label': `Retirar a ${j.name}`, alTocar: () => preguntar(`¿Retirar a ${j.name} de la sala? No podrá volver a entrar.`, 'Retirar', () => sesion.retirarJugador(uid)) }, 'Retirar')
        : null);
  }));
}

// ── Controles ───────────────────────────────────────────
const siguiente = () => (ganadoresRonda().ll ? sesion.nuevaRonda() : sesion.cantar());
$('b-iniciar').onclick = () => accion($('b-iniciar'), 's-error', () => sesion.iniciar());
$('b-cantar').onclick = () => accion($('b-cantar'), 's-error', siguiente);
$('b-otro').onclick = () => accion($('b-otro'), 's-error', () => sesion.guardarCarton());
$('b-tomar').onclick = () => accion($('b-tomar'), 's-error', () => sesion.tomarAnfitrion());
setInterval(() => { if (sala) $('aviso-anfitrion').hidden = !sesion.puedeTomarAnfitrion(); }, 5000);

function pararAuto() { auto = false; clearTimeout(relojAuto); $('auto').checked = false; }
function programarAuto() {
  clearTimeout(relojAuto);
  relojAuto = setTimeout(async () => {
    if (!auto || !sala) return;
    if (ganadoresRonda().ll || n.listaCantados(sala.calls?.[ronda()]).length === 75) { pararAuto(); return; }
    // Espera si se perdió la red o si se está celebrando un premio.
    if (conectado && Date.now() >= pausaHasta) {
      try { await sesion.cantar(); } catch (e) { mostrarError('s-error', e); }
    }
    if (auto) programarAuto();
  }, Number($('intervalo').value) * 1000);
}
$('auto').onchange = () => { auto = $('auto').checked; if (auto) programarAuto(); else pararAuto(); };
$('intervalo').onchange = () => { if (auto) programarAuto(); };

for (const r of document.querySelectorAll('[name=modo]')) {
  r.checked = r.value === modo;
  r.onchange = () => { modo = r.value; memoria.guardar('modo', modo); pintar(); };
}

const enlace = () => {
  const url = new URL(location.pathname, location.origin);
  if (emulador) url.searchParams.set('emulador', '1');
  url.searchParams.set('sala', sesion.codigo);
  return url.href;
};
const textoInvitacion = () => `¡Te invito a jugar Bingo Familiar! 🎱\nSala ${sesion.codigo}: ${enlace()}`;
$('b-copiar').onclick = async () => {
  try { await navigator.clipboard.writeText(enlace()); $('b-copiar').textContent = '¡Enlace copiado!'; } catch { $('b-copiar').textContent = enlace(); }
  setTimeout(() => { $('b-copiar').textContent = 'Copiar enlace'; }, 4000);
};

function preguntar(texto, si, alAceptar, extra) {
  $('pregunta-texto').textContent = texto;
  $('pregunta-si').textContent = si;
  const cerrar = (f) => () => { $('d-pregunta').close(); f?.(); };
  $('pregunta-si').onclick = cerrar(() => accion(null, 's-error', alAceptar));
  $('pregunta-extra').hidden = !extra;
  if (extra) { $('pregunta-extra').textContent = extra.texto; $('pregunta-extra').onclick = cerrar(() => accion(null, 's-error', extra.hacer)); }
  $('d-pregunta').showModal();
}
$('pregunta-no').onclick = () => $('d-pregunta').close();
$('b-salir').onclick = () => {
  const s = sesion;
  const irse = async (tarea) => { volver(); await tarea.catch((e) => {
    if (sesion) return;
    // La orden ya está en cola: el SDK la envía al reconectar.
    if (e.tipo === 'sin-red') $('inicio-error').textContent = 'Sin conexión: tu salida se enviará cuando vuelva la red. Deja esta página abierta.';
    else mostrarError('inicio-error', e);
  }); };
  preguntar('¿Salir de la sala?', 'Salir', () => irse(s.salir()),
    s.esAnfitrion() ? { texto: 'Cerrar la sala para todos', hacer: () => irse(s.cerrarSala()) } : null);
};

const tabs = [...document.querySelectorAll('[role=tab]')];
function elegirTab(t) {
  for (const x of tabs) {
    x.setAttribute('aria-selected', String(x === t)); x.tabIndex = x === t ? 0 : -1;
    $(x.getAttribute('aria-controls')).hidden = x !== t;
  }
}
tabs.forEach((t, i) => {
  t.onclick = () => elegirTab(t);
  t.onkeydown = (ev) => {
    const paso = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    if (paso) { const d = tabs[(i + paso + tabs.length) % tabs.length]; elegirTab(d); d.focus(); }
  };
});

// ── Editor de figuras ───────────────────────────────────
let dibujo = new Set();
function cargarEditor() {
  const presets = $('ed-cual').value === 'f1' ? n.PRESETS_1 : n.PRESETS_2;
  $('ed-preset').replaceChildren(...Object.keys(presets).map((k) => el('option', { value: k }, k)));
  usarPreset();
}
function usarPreset() {
  const presets = $('ed-cual').value === 'f1' ? n.PRESETS_1 : n.PRESETS_2;
  dibujo = new Set(presets[$('ed-preset').value]);
  $('ed-nombre').value = $('ed-preset').value;
  pintarEditor();
}
function pintarEditor() {
  const celdas = [];
  for (let fila = 0; fila < 5; fila++) {
    for (let col = 0; col < 5; col++) {
      const i = col * 5 + fila;
      celdas.push(i === n.CENTRO ? el('span', { clase: 'centro-libre' }) : el('button', {
        type: 'button', clase: dibujo.has(i) ? 'si' : '', 'aria-pressed': String(dibujo.has(i)), 'data-i': i,
        'aria-label': `Columna ${n.LETRAS[col]}, fila ${fila + 1}`,
        alTocar: () => {
          $('ed-estado').textContent = '';
          if (dibujo.has(i)) dibujo.delete(i);
          else if ($('ed-cual').value === 'f1' && dibujo.size >= n.MAX_FIG1) { $('ed-estado').textContent = `La figura 1 usa hasta ${n.MAX_FIG1} casillas.`; return; } else dibujo.add(i);
          pintarEditor();
          $('ed-grilla').querySelector(`[data-i="${i}"]`)?.focus();
        },
      }));
    }
  }
  $('ed-grilla').replaceChildren(...celdas);
}
$('ed-cual').onchange = cargarEditor;
$('ed-preset').onchange = usarPreset;
$('ed-guardar').onclick = () => {
  const nombre = $('ed-nombre').value.trim().slice(0, 28);
  if (!nombre || !dibujo.size) { $('ed-estado').textContent = 'Falta el nombre o el dibujo.'; return; }
  accion($('ed-guardar'), 'ed-estado', async () => {
    await sesion.guardarFigura($('ed-cual').value, n.figura(nombre, [...dibujo]));
    $('ed-estado').textContent = 'Figura guardada.';
  });
};
cargarEditor();

// ── Pantalla encendida durante la partida ───────────────
let bloqueo = null;
async function mantenerPantalla() { try { bloqueo = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ } }
function soltarPantalla() { bloqueo?.release().catch(() => {}); bloqueo = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && sala) mantenerPantalla(); });
