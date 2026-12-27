// Genera database.rules.json. Uso: node scripts/generar-reglas.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CASILLAS } from '../js/nucleo.js';

const R = "root.child('rooms').child($code)";
const yo = 'auth.uid';
const HOY = 'now - 86400000';
const miembro = `auth != null && ${R}.child('players').child(${yo}).exists() && ${R}.child('players').child(${yo}).child('left').val() !== true && !${R}.child('removed').child(${yo}).exists()`;
const anfitrion = `auth != null && ${R}.child('meta/host').val() === ${yo}`;
const anfitrionAusente = `${R}.child('players').child(data.val())`;
const rondaActual = `$r === 'r' + ${R}.child('meta/round').val()`;
const libre = `(!${R}.exists() || ${R}.child('meta/createdAt').val() < ${HOY})`;
// Estrenar una sala: el código está libre y lo escrito no conserva números de una partida anterior.
const estrena = (sala) => `(${libre} && !${sala}.child('calls').exists())`;
const subir = (n) => `newData${'.parent()'.repeat(n)}`;
const gana = CASILLAS.map((i) =>
  `(($p !== 'll' && !${R}.child('meta/figs').child($p).child('cells/c${i}').exists()) || ${R}.child('calls').child($r).child('n' + ${R}.child('cards').child($r).child($uid).child('c${i}').val()).exists())`).join(' && ');

const hora = { '.validate': 'newData.isNumber() && newData.val() <= now' };
const otro = { $otro: { '.validate': false } };

const carton = Object.fromEntries(CASILLAS.map((i) => {
  const col = Math.floor(i / 5);
  const previas = CASILLAS.filter((j) => j < i && Math.floor(j / 5) === col);
  const distintas = previas.map((j) => ` && newData.val() !== newData.parent().child('c${j}').val()`).join('');
  return [`c${i}`, { '.validate': `newData.isNumber() && newData.val() % 1 === 0 && newData.val() >= ${col * 15 + 1} && newData.val() <= ${col * 15 + 15}${distintas}` }];
}));

export const reglas = {
  rules: {
    '.read': false,
    '.write': false,
    rooms: {
      $code: {
        '.read': miembro,
        // Solo crear en un código libre (o vencido hace más de 24 h) o borrar la sala propia.
        '.write': `auth != null && ((${libre} && newData.child('meta/host').val() === ${yo} && newData.child('meta/createdAt').val() === now && newData.child('players').child(${yo}).exists() && !newData.child('calls').exists() && !newData.child('cards').exists() && !newData.child('winners').exists() && !newData.child('last').exists() && !newData.child('removed').exists()) || (${R}.child('meta/host').val() === ${yo} && !newData.exists()))`,
        '.validate': "$code.matches(/^[A-HJ-NP-Z]{5}$/) && newData.hasChildren(['meta', 'players'])",
        meta: {
          // Las salas del cliente anterior (códigos de 4 letras) quedan guardadas, pero fuera de alcance.
          '.read': 'auth != null && $code.length === 5',
          '.write': `${anfitrion} && newData.exists()`,
          '.validate': "newData.hasChildren(['host', 'createdAt', 'state', 'round', 'figs'])",
          host: {
            '.write': `${miembro} && newData.val() === ${yo} && (!${anfitrionAusente}.exists() || ((${anfitrionAusente}.child('online').val() !== true || ${anfitrionAusente}.child('left').val() === true) && ${anfitrionAusente}.child('lastSeen').val() < now - 60000))`,
            '.validate': `newData.val() === ${yo}`,
          },
          createdAt: { '.validate': 'newData.val() === now || newData.val() === data.val()' },
          // A la espera solo se vuelve con una ronda nueva: si no, se podrían cambiar las figuras a mitad de la partida.
          state: { '.validate': `newData.val() === 'playing' || (newData.val() === 'lobby' && (${estrena(subir(2))} || data.val() === 'lobby' || newData.parent().child('round').val() === ${R}.child('meta/round').val() + 1))` },
          round: { '.validate': `newData.isNumber() && ((${estrena(subir(2))} && newData.val() === 1) || (data.exists() && (newData.val() === data.val() || (newData.val() === data.val() + 1 && newData.parent().child('state').val() === 'lobby'))))` },
          figs: {
            '.validate': "newData.hasChildren(['f1', 'f2'])",
            $f: {
              '.validate': `($f === 'f1' || $f === 'f2') && newData.hasChildren(['name', 'cells']) && (${estrena(subir(3))} || ${R}.child('meta/state').val() === 'lobby')`,
              name: { '.validate': 'newData.isString() && newData.val().length > 0 && newData.val().length <= 28' },
              cells: { '.validate': 'newData.hasChildren()', $c: { '.validate': 'newData.val() === true && $c.matches(/^c([0-9]|1[013-9]|2[0-4])$/)' } },
              ...otro,
            },
          },
          ...otro,
        },
        players: {
          $uid: {
            '.write': `auth != null && $uid === ${yo} && newData.exists() && ${R}.child('meta').exists() && !${R}.child('removed').child($uid).exists()`,
            // Cada persona se inscribe solo a sí misma, también al crear la sala.
            '.validate': `$uid === ${yo} && newData.hasChildren(['name', 'joinedAt', 'online', 'lastSeen'])`,
            name: { '.validate': 'newData.isString() && newData.val().length > 0 && newData.val().length <= 16' },
            joinedAt: hora,
            lastSeen: hora,
            online: { '.validate': 'newData.isBoolean()' },
            left: { '.validate': 'newData.isBoolean()' },
            ...otro,
          },
        },
        removed: {
          $uid: { '.write': `${anfitrion} && $uid !== ${yo}`, '.validate': 'newData.val() === true' },
        },
        cards: {
          $r: {
            $uid: {
              // Se puede cambiar de cartón hasta que sale el primer número de la ronda.
              '.write': `$uid === ${yo} && ${miembro} && ${rondaActual} && !${R}.child('calls').child($r).exists() && newData.exists()`,
              '.validate': `newData.hasChildren([${CASILLAS.map((i) => `'c${i}'`).join(', ')}])`,
              ...carton,
              ...otro,
            },
          },
        },
        calls: {
          $r: {
            $n: {
              '.write': `${anfitrion} && ${rondaActual} && ${R}.child('meta/state').val() === 'playing' && !data.exists() && newData.exists() && !${R}.child('winners').child($r).child('ll').exists()`,
              '.validate': "$n.matches(/^n([1-9]|[1-6][0-9]|7[0-5])$/) && newData.parent().parent().parent().child('last/n').val() === $n && newData.parent().parent().parent().child('last/r').val() === $r && newData.parent().parent().parent().child('last/seq').val() === newData.val()",
            },
          },
        },
        last: {
          '.write': `${anfitrion} && newData.exists()`,
          '.validate': `newData.hasChildren(['n', 'r', 'seq', 'at']) && newData.child('r').val() === 'r' + ${R}.child('meta/round').val() && !${R}.child('calls').child(newData.child('r').val()).child(newData.child('n').val()).exists() && newData.parent().child('calls').child(newData.child('r').val()).child(newData.child('n').val()).val() === newData.child('seq').val() && newData.child('seq').val() === (data.child('r').val() === newData.child('r').val() ? data.child('seq').val() + 1 : 1)`,
          n: { '.validate': 'newData.isString()' },
          r: { '.validate': 'newData.isString()' },
          seq: { '.validate': 'newData.isNumber()' },
          at: { '.validate': 'newData.val() === now' },
          ...otro,
        },
        winners: {
          $r: {
            $p: {
              '.validate': "$p === 'f1' || $p === 'f2' || $p === 'll'",
              // Un premio se cierra con el número en que se cantó; en ese mismo número puede haber empate.
              seq: {
                '.write': `${miembro} && newData.exists()`,
                '.validate': `newData.val() === ${R}.child('last/seq').val() && ${R}.child('last/r').val() === $r && (!data.exists() || data.val() === newData.val()) && newData.parent().child('uids').child(${yo}).exists()`,
              },
              uids: {
                $uid: {
                  '.write': `$uid === ${yo} && ${miembro} && ${rondaActual} && !data.exists() && newData.exists()`,
                  '.validate': `newData.val() === true && ${R}.child('last/r').val() === $r && newData.parent().parent().child('seq').val() === ${R}.child('last/seq').val() && ${gana}`,
                },
              },
              ...otro,
            },
          },
        },
        ...otro,
      },
    },
  },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const destino = new URL('../database.rules.json', import.meta.url);
  const texto = `${JSON.stringify(reglas, null, 2)}\n`;
  if (process.argv.includes('--check')) {
    if (readFileSync(destino, 'utf8') !== texto) { console.error('database.rules.json no coincide: ejecuta npm run reglas'); process.exit(1); }
    console.log('Reglas al día');
  } else {
    writeFileSync(destino, texto);
  }
}
