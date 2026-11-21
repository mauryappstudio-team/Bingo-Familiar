# Bingo Familiar Chile — Especificación técnica Etapa 1 (v3)

**Proyecto:** `mauryappstudio/Bingo-Familiar` · **Base de código analizada:** `index.html` (1.948 líneas), `manifest.json`, íconos, commit `a2e9570`
**Reemplaza a:** `especificacion-etapa1-seguridad-v2.md`
**Modo:** solo análisis. No se modificó el repositorio ni se instaló, commiteó o desplegó nada; no se cambió Firebase ni se activaron servicios de pago.

---

## 1. Resumen ejecutivo

La Etapa 1 convierte el prototipo actual (un `index.html` que escribe directamente en una base de datos que estuvo pública) en una aplicación **recreativa, con el servidor como autoridad**:
- El servidor reparte cartones, canta números, valida premios y suma porotos.
- Los clientes solo leen el estado y escriben su presencia.

La v3 corrige 24 problemas de la v2 (sección 3). Los más importantes:
- **La contradicción entre `sameBall` y el cierre inmediato de la ronda.** Se resuelve con **ventanas de reclamación** de duración acotada. Mientras hay una ventana abierta no se canta ninguna bola, como en el bingo de salón ("¡revisen los cartones!").
- **Errores en las transacciones:** abortar con el primer valor `null`, efectos secundarios dentro del callback y una respuesta al cliente que no salía de lo confirmado.
- **Cartones no idempotentes.** Ahora se derivan de una semilla secreta por ronda: cualquier reintento produce exactamente el mismo cartón.
- **Presencia por usuario**, que fallaba con dos pestañas abiertas. Ahora es por conexión.
- **Costos presentados como garantizados.** Se separa con claridad lo que funciona sin Blaze de lo que lo requiere.

**Estrategia de costo mínimo:** todo el desarrollo y las pruebas (incluidas las 12 rondas automáticas y la prueba E2E) corren en el **Firebase Emulator Suite**, sin plan Blaze ni servicios pagados. **Blaze solo se necesitará el día del despliegue en producción**, que requerirá una autorización aparte, porque Cloud Functions no se puede desplegar en el plan Spark.

**Implementación:** en 6 entregas pequeñas (1A–1F, sección 12), cada una con pruebas y un criterio de aprobación propio, pensadas para trabajarlas con Claude Code en sesiones cortas y verificables.

---

## 2. Decisiones confirmadas

| # | Decisión | Dónde se aplica |
|---|---|---|
| C1 | Solo recreativo, con porotos virtuales sin valor monetario | Todo el documento |
| C2 | Sin apuestas, pozos, recargas, premios canjeables ni transferencias | Modelo de datos (§5), funciones (§4.3), pruebas de búsqueda en CI (§10) |
| C3 | Premios: Figura 1 = 50, Figura 2 = 100, Cartón lleno = 300 porotos | §8.1 (valores iniciales; el rango configurable se mantiene como límite del servidor) |
| C4 | Máximo de 30 jugadores por sala | `joinRoom` con transacción (§4.3) |
| C5 | Códigos de sala de 5 caracteres, sin colisiones | `createRoom` (§4.3, §9.4) |
| C6 | Empates `sameBall`: ganan todos los que completen válidamente con la misma bola | §8 |
| C7 | Firebase Hosting preferido, previa identificación del alojamiento actual | §4.5 |
| C8 | JavaScript separado en módulos comprobables | §4.4 |
| C9 | Arquitectura preparada para perfiles, niveles, avatares, cartones cosméticos, torneos y salas internacionales (sin implementarlos) | §4.6 |
| C10 | Sin Blaze ni servicios pagados durante el análisis y las pruebas locales | §11, §12 |
| C11 | No borrar las salas antiguas sin autorización posterior | §13 |
| C12 | Reglas de producción bloqueadas (`.read: false`, `.write: false`) hasta un despliegue autorizado | §6.5, §13 |

---

## 3. Errores y contradicciones de la v2 corregidos

| # | Problema en la v2 | Por qué era un problema | Corrección en la v3 |
|---|---|---|---|
| E1 | `sameBall` aceptaba coganadores "hasta la siguiente bola", pero `claimPrize` pasaba la ronda a `finished` al adjudicar el último premio | El coganador del último premio era rechazado: contradicción directa | **Ventanas de reclamación** con hora de cierre y fase `closing` (§7, §8) |
| E2 | La ventana `sameBall` dependía de cuándo el anfitrión cantaba la siguiente bola | Con el cantado automático cada 2-3 s, un coganador lento perdía el premio; con cantado manual, la ventana podía quedar abierta sin límite | Ventana de **5 s** con hora de cierre; `callNumber` queda **bloqueado** mientras haya una ventana abierta |
| E3 | Callbacks de transacción con `if (!live) return;` | En el Admin SDK, el callback suele ejecutarse primero con `null` (sin caché local). Devolver `undefined` **aborta** la transacción y la operación falla sin motivo real | Patrón `if (cur === null) return null;` (deja que el servidor reintente con el valor real) y tratamiento explícito de una sala inexistente (§9.2) |
| E4 | Variable `outcome` modificada dentro del callback | Efecto secundario: el callback se reejecuta y la variable puede no coincidir con lo confirmado | Callbacks **puros**; la respuesta se deriva **solo de `result.snapshot`** confirmado (§9.2) |
| E5 | `Date.now()` dentro del callback | Resultado distinto en cada reintento; difícil de probar | `now` se captura una sola vez fuera de la transacción y se pasa como parámetro |
| E6 | `claimPrize` leía `settings` fuera de la transacción | Si se cambiaba la configuración entre rondas, podía aplicarse un premio de otra ronda | La configuración **se congela** en `live.round.settings` al repartir; el callback la lee desde el mismo nodo |
| E7 | `updateSettings` (escribe `settings`) y `newRound` (escribe `live`) en nodos distintos | Condición de carrera: cambiar la configuración justo al iniciar la ronda | La configuración editable vive en `live.nextSettings` y se modifica con una transacción sobre `live` |
| E8 | Cartones generados al azar en cada intento de reparto | Dos reanudaciones simultáneas o un reintento podían **cambiar un cartón que el jugador ya había visto** | Cartón = función determinista de **semilla secreta por ronda + uid**. Reintentos y llegadas tardías producen el mismo cartón (§9.3) |
| E9 | El "relleno" de `history` en `newRound` ocurría después de reiniciar `live` | Los datos de la ronda ya se habían borrado: el historial no podía reconstruirse | `newRound` escribe `history` de la ronda N **antes** de reiniciar `live` (idempotente) |
| E10 | Bola 75: "el siguiente `callNumber` cierra la ronda", pero no hay bola 76 | Comportamiento indefinido | Al cantar la bola 75 se abre una **ventana final de 15 s** y luego se cierra la ronda (§7.3) |
| E11 | `endRound` cerraba de inmediato aunque hubiera una ventana abierta | Anulaba reclamos válidos en tránsito | Cierre manual con un margen ≥5 s que respeta las ventanas abiertas |
| E12 | `joinRoom` revisaba el cupo sin transacción | Dos ingresos simultáneos con 29 jugadores dejaban la sala con 31 | Transacción sobre `members` |
| E13 | `createRoom` sin orden ni recuperación ante fallas | Código reservado sin sala, o sala sin código | Orden definido, estado `pending` y limpieza (§9.4) |
| E14 | Presencia como un solo `{online}` por usuario | Con dos pestañas, al cerrar una el usuario figuraba desconectado → **traspaso de anfitrión erróneo** | Presencia **por conexión** (`connections/{connId}`); en línea = tiene al menos una conexión |
| E15 | El auto-cantado podía correr en dos pestañas | Llamadas duplicadas (rechazadas, pero con costo y ruido) | Bloqueo entre pestañas con la **Web Locks API** (`navigator.locks`) |
| E16 | El cliente escribía su nombre, con validación débil por regex | Aceptaba nombres solo con espacios, caracteres de control o invisibles; validar en reglas es frágil | El nombre se escribe **solo vía `renameMember`** (función) con normalización y lista de caracteres permitidos. El cliente **solo escribe presencia** |
| E17 | El dueño podía leer sus cartones de rondas anteriores y después de salir de la sala | Requisito de proteger los cartones antiguos | La regla exige miembro activo **y** que la ronda pedida sea la actual (`roundKey`) |
| E18 | `$roundId` (string en las reglas) comparado con `roundId` (número) | Las comparaciones string/número en reglas son frágiles | Ruta con `roundKey` string (`"r0007"`) y comparación de string con string |
| E19 | `ensureHost` "lo dispara el siguiente miembro que llame a una función" | Indefinido: quién, cuándo, qué pasa si nadie llama | Llamada explícita desde los clientes al detectar al anfitrión sin conexiones por 90 s, con validación en el servidor (§9.6) |
| E20 | Las celebraciones podían repetirse al reconectar o recargar | Requisito de no repetir pantallas ni celebraciones | Celebrar solo **diferencias observadas en vivo**; al cargar se muestra el resultado estático; registro en `sessionStorage` (§9.7) |
| E21 | No se consideraba que RTDB no guarda objetos ni arreglos vacíos | `called`, `winners` y `scores` pueden "desaparecer"; los callbacks fallarían con `undefined` | Normalización obligatoria (`normalizeLive()`) en el servidor y en el cliente |
| E22 | Costos "US$0–5/mes" presentados como seguros; faltaban Cloud Scheduler, Artifact Registry, Cloud Build y reCAPTCHA; se daba por hecho que las alertas de presupuesto "protegen" | Las alertas **solo notifican; no detienen el gasto** | Sección 11 rehecha: rangos no garantizados, servicios por categoría, controles de abuso e interruptor de emergencia |
| E23 | No se aclaraba que **sin Blaze no hay Functions en producción** | El orden de despliegue de la v2 era inviable sin Blaze | Separación explícita: local sin Blaze / producción con Blaze (§11) |
| E24 | Código compartido (patrones, cartones) supuesto para cliente y servidor sin definir el empaquetado | Firebase solo sube la carpeta `functions/`: un `shared/` externo no se despliega | Núcleo compartido en JS puro, sincronizado en ambas carpetas por script y con control de igualdad en CI (§4.4) |

Otros ajustes menores: verificación de la revocación de listeners activos al salir de la sala (prueba N13); `removeMember` para liberar cupos ocupados por "fantasmas" (identidad perdida); un modo de prueba y una inyección de fallas **activables solo en el emulador**.

---

## 4. Arquitectura técnica propuesta

### 4.1 Vista general

```
 Navegador / PWA (celular o computador)
 ├─ public/index.html + public/js/*.js (módulos ES, sin bundler)
 ├─ Firebase JS SDK (Auth anónima, RTDB solo lectura + presencia, Functions callable, App Check)
 │
 ├──lee──▶ Realtime Database  rooms/{roomId}/{meta,members,presence,live,history}
 │                            roomPrivate/{roomId}/cards/{roundKey}/{uid}   (solo el propio)
 │                            userRooms/{uid}/current                       (solo el propio)
 └─llama─▶ Cloud Functions (callable v2, us-central1)
              createRoom · joinRoom · renameMember · leaveRoom · removeMember
              updateSettings · newRound · resumeDealing · callNumber
              claimPrize · finalizeRound · endRound · ensureHost
              [prod] cleanupRooms (programada, opcional: ver §11)
              └─ Admin SDK: única vía de escritura de estado de juego
```

### 4.2 Principios

1. **El servidor es la autoridad:** nada que afecte el resultado se decide en el cliente.
2. **Un solo nodo transaccional por sala (`live`)** para todo lo que cambia en una ronda. Esto serializa los reclamos, el cantado, el cierre y la nueva ronda.
3. **Operaciones idempotentes** con parámetros de expectativa (`expectedRoundId`, `expectedCount`, `roundKey`).
4. **Determinismo donde se reintenta:** cartones derivados de una semilla; historial escrito desde un estado congelado.
5. **El cliente solo dibuja el estado:** `render(state)` sin efectos; los efectos (sonido, confeti) se disparan solo por diferencias observadas.
6. **Mínimo privilegio:** el cliente escribe únicamente su presencia.
7. **Costo controlado por diseño:** listeners por subnodo, nodos pequeños, límites de uso, `maxInstances`, interruptor de mantenimiento.

### 4.3 Catálogo de Cloud Functions

| Función | Quién | Resumen |
|---|---|---|
| `createRoom({name})` | Usuario autenticado | Crea una sala `pending`, reserva un código de 5 caracteres y la activa (§9.4) |
| `joinRoom({code, name})` | Usuario autenticado | Transacción de cupo (≤30) sobre `members`; idempotente; cartón determinista si hay ronda en curso |
| `renameMember({roomId, name})` | Miembro | Normaliza y valida el nombre (§6.3) |
| `leaveRoom({roomId})` | Miembro | `status: "left"`; si era el anfitrión, traspasa el rol |
| `removeMember({roomId, uid})` | Anfitrión | Libera el cupo de un fantasma (identidad perdida). **No transfiere porotos** |
| `updateSettings({roomId, settings})` | Anfitrión | Transacción en `live.nextSettings`; solo en `lobby` o `finished` |
| `newRound({roomId, expectedRoundId})` | Anfitrión | Un toque: finaliza si hace falta, guarda el historial, reparte y pasa a jugar (§7.4) |
| `resumeDealing({roomId, roundKey})` | Miembro | Completa un reparto interrumpido (idempotente) |
| `callNumber({roomId, expectedCount})` | Anfitrión | Canta una bola si no hay ventanas abiertas y respeta el intervalo mínimo |
| `claimPrize({roomId, roundKey, type})` | Miembro | Valida contra el cartón privado y suma porotos (§8) |
| `finalizeRound({roomId, roundKey})` | Miembro | Cierra la ronda si ya pasó `closesAt` (idempotente) |
| `endRound({roomId, expectedRoundId})` | Anfitrión | Cierre manual con margen de gracia |
| `ensureHost({roomId})` | Miembro | Traspaso si el anfitrión no tiene conexiones hace >90 s |
| `cleanupRooms` | Programada (solo en producción) | Borra salas expiradas y salas `pending` huérfanas |

Todas las funciones:
- exigen `request.auth`;
- validan su entrada con `zod`;
- responden con `HttpsError` tipados;
- consultan `config/maintenance` (interruptor de emergencia);
- llevan `maxInstances` acotado;
- tendrán `enforceAppCheck: true` cuando App Check se active (§6.6).

### 4.4 Estructura de módulos

**Cliente** (sin bundler; módulos ES nativos servidos por Hosting; SDK de Firebase con versión fija):

| Módulo | Responsabilidad | Comprobable sin navegador |
|---|---|---|
| `public/js/shared/bingo-core.js` | Patrones, validación de figuras, normalización de `live`, cálculo de "mi patrón completo" | Sí (puro) |
| `public/js/firebase.js` | Inicialización de App, Auth, RTDB, Functions y App Check; conexión a emuladores en local | — |
| `public/js/auth.js` | `ensureSignedIn()` con persistencia local | Parcial |
| `public/js/api.js` | Envoltorios de `httpsCallable` con reintentos acotados y mensajes en español | Sí (con mocks) |
| `public/js/room-controller.js` | Listeners únicos, presencia por conexión, reconexión, `roundKey` del cartón | Sí (con emulador) |
| `public/js/state.js` | `deriveView(snapshots)` → estado de pantalla (puro) | Sí |
| `public/js/effects.js` | Diferencias entre estados → efectos (sonido, confeti, voz) con deduplicación | Sí |
| `public/js/auto-caller.js` | Temporizador único con Web Locks y `expectedCount` | Sí |
| `public/js/storage.js` | `localStorage`/`sessionStorage` con `try/catch` | Sí |
| `public/js/ui/*.js` | Render de inicio, lobby, juego, resultados y marcador (sin lógica de juego) | Parcial |

**Servidor:** Functions en **JavaScript ESM con `// @ts-check` y JSDoc**, con verificación de tipos en CI (`tsc --noEmit`). Es la opción de menor costo: comparte el mismo `bingo-core.js` que el cliente sin un paso de compilación, y mantiene el chequeo de tipos.

| Módulo | Contenido |
|---|---|
| `functions/index.js` | Exporta las funciones |
| `functions/src/rooms.js` | `createRoom`, `joinRoom`, `renameMember`, `leaveRoom`, `removeMember`, `ensureHost` |
| `functions/src/rounds.js` | `updateSettings`, `newRound`, `resumeDealing`, `callNumber`, `finalizeRound`, `endRound` |
| `functions/src/claims.js` | `claimPrize` |
| `functions/src/cleanup.js` | `cleanupRooms` |
| `functions/src/lib/transitions.js` | **Funciones puras** `(live, input, now) → nextLive \| abort` usadas dentro de los callbacks: el corazón comprobable del motor |
| `functions/src/lib/cards.js` | Generación determinista con HMAC-SHA256 y semilla |
| `functions/src/lib/{rateLimit,names,errors,guards,history}.js` | Utilidades |
| `functions/shared/bingo-core.js` | Copia sincronizada del núcleo compartido |

**Sincronización del núcleo:**
- La fuente canónica es `shared/bingo-core.js` en la raíz.
- `npm run sync-shared` lo copia a `public/js/shared/` y a `functions/shared/`.
- CI falla si los tres archivos no son idénticos (hash).

### 4.5 Alojamiento actual e implicaciones de migración

**Lo verificable desde el repositorio:**
- Solo contiene `index.html`, `manifest.json`, `icon.png`, `icon-512.png` y un `README.md` mínimo.
- **No hay** `firebase.json`, `.firebaserc`, `CNAME`, `.nojekyll` ni flujos de GitHub Actions.
- Conclusión: el sitio **no se despliega a Firebase Hosting desde este repositorio** ni con Actions.
- Las opciones posibles son: (a) GitHub Pages en modo "desplegar desde una rama", que no deja archivos en el repo; (b) otro servicio; o (c) ningún alojamiento, con el archivo abierto localmente o compartido.

**Lo que no pude comprobar:** la red de esta sesión bloqueó las consultas a `*.github.io`, `*.web.app` y `*.firebaseapp.com`.

**Cómo comprobarlo usted (2 minutos, solo lectura):**
1. GitHub → repositorio → **Settings → Pages**: indica si está activo, desde qué rama y con qué URL.
2. Firebase Console → **Hosting**: indica si hay sitios y versiones publicadas.

**Implicaciones de migrar a Firebase Hosting:**

| Aspecto | Implicación |
|---|---|
| URL | Cambia (p. ej. a `bingo-familiar-a3587.web.app` o a un dominio propio). Si había GitHub Pages, publicar ahí una página de aviso o redirección y luego desactivarlo |
| Origen web | `localStorage` e IndexedDB son por origen: **las identidades anónimas no se trasladan**. Como la app no está en uso, el impacto es nulo |
| PWA instalada | Habría que reinstalarla desde la nueva URL |
| App Check y API key | Registrar y restringir por el dominio nuevo |
| Costo | Hosting funciona en el plan Spark (sin costo dentro de sus cuotas) |
| Ventajas | Canales de vista previa, reversión con un clic, mismo proyecto que la base y las funciones, emulador local |
| Estructura | Los archivos web se mueven a `public/`. Las rutas relativas (`manifest.json`, íconos) se mantienen dentro de esa carpeta |

### 4.6 Preparación para el futuro (sin implementar)

| Capacidad | Qué deja listo la Etapa 1 |
|---|---|
| Identidad recuperable | Todo indexado por `uid`. `linkWithCredential` conservará el mismo `uid`. Nunca se identifica por nombre ni por dispositivo |
| Perfiles, niveles y XP | `history/{roundKey}` inmutable con ganadores y bola de cada premio; espacios `profiles/`, `users/` y `xpEvents/` reservados (denegados). La XP se calculará en el servidor a partir del historial, con claves naturales para evitar duplicados |
| Avatares y cartones cosméticos | `members/{uid}.cosmetics` reservado en el modelo (el servidor lo ignora en esta etapa); `catalog/` e `inventory/` reservados. Los cosméticos no darán ninguna ventaja de juego |
| Compras cosméticas | `purchases/` reservado. Principios: verificación de compras en el servidor, **nunca vender porotos** y **sin cajas de botín** |
| Salas públicas | `roomId` separado del `code`; `meta.visibility` y `meta.mode` existen; índice `publicRooms/` reservado |
| Torneos y salas internacionales | Servidor autoritativo; `schemaVersion`; horas del servidor; `meta.locale` (`"es-CL"`) y textos centralizados en `ui/strings.js` para traducirlos; el cantado por servidor (Cloud Tasks) queda como evolución futura |

---

## 5. Modelo de datos

```
roomCodes/{CODE}                  { roomId, state: "active", expiresAt }                ← solo Functions
rooms/{roomId}/
  meta/        { hostUid, code, state: "pending"|"active", createdAt, expiresAt,
                 schemaVersion: 3, visibility: "private", mode: "classic",
                 locale: "es-CL", maxPlayers: 30 }                                       ← solo Functions
  members/{uid}/ { name, joinedAt, role: "host"|"player", status: "active"|"left"|"removed" } ← solo Functions
  presence/{uid}/ { connections: { connId: { at } }, lastSeen }                          ← dueño (§6)
  live/        {                                                                         ← solo Functions
    rev, roundId, roundKey, phase: "lobby"|"dealing"|"playing"|"closing"|"finished",
    nextSettings: { fig1:{name,cells,points}, fig2:{name,cells,points}, full:{points},
                    tiePolicy:"sameBall", claimWindowSec:5, finalWindowSec:15 },
    round: {
      settings: <copia congelada de nextSettings>,
      called: [n, …], calledCount, lastCallAt, dealingStartedAt, startedAt,
      prizes: { fig1|fig2|full: { status: "open"|"window"|"closed",
                                   ball, windowClosesAt, winners: { uid: points } } },
      closing: { reason: "allPrizes"|"allBalls"|"manual", closesAt },
      finishedAt
    },
    scores: { uid: int }                                    ← acumulado de la sala; NO se reinicia por ronda
  }
  history/{roundKey}/ { settings, prizes, calledCount, startedAt, finishedAt }           ← solo Functions (inmutable)
roomPrivate/{roomId}/
  seeds/{roundKey}                 "<32 bytes aleatorios, base64>"                       ← solo Functions; sin lectura
  cards/{roundKey}/{uid}           [[5 números] × 5]                                     ← solo Functions; lectura: §6
userRooms/{uid}/current            { roomId, code, joinedAt }                            ← solo Functions; lectura: dueño
rateLimits/{bucket}/…              contadores por uid e IP (IP con hash)                 ← solo Functions
config/                            { maintenance: false, minClientVersion, limits:{…} }  ← lectura: autenticado
RESERVADOS (denegados): profiles/ users/ xpEvents/ inventory/ catalog/ purchases/ publicRooms/ tournaments/
```

**Notas:**
- `roundKey = "r" + roundId` con relleno de 4 dígitos (`r0001`). Se usa en rutas y en las reglas (comparación string con string).
- **Tamaño de `live`:** ≤75 números, ≤30 puntajes y dos figuras de ≤24 celdas: unos 4-6 KB. Las transacciones son baratas.
- **Normalización:** RTDB no guarda objetos ni arreglos vacíos, así que `called`, `prizes.*.winners` o `scores` pueden faltar. `normalizeLive()` (en `bingo-core.js`) los rellena antes de cualquier lógica, tanto en el servidor como en el cliente.
- **`scores`** guarda puntajes acumulados que solo crecen. **No existe ningún campo de saldo, entrada, pozo ni transferencia.**

---

## 6. Reglas de seguridad

### 6.1 `database.rules.json` propuesto (para el emulador ahora y para producción cuando se autorice)

```json
{
  "rules": {
    ".read": false,
    ".write": false,

    "rooms": {
      "$roomId": {
        ".read": "auth != null && data.child('meta/state').val() === 'active' && data.child('members').child(auth.uid).child('status').val() === 'active' && root.child('config/maintenance').val() !== true",

        "presence": {
          "$uid": {
            ".write": "auth != null && auth.uid === $uid && root.child('rooms').child($roomId).child('members').child($uid).child('status').val() === 'active' && root.child('config/maintenance').val() !== true",
            "connections": {
              "$connId": {
                ".validate": "$connId.length >= 10 && $connId.length <= 32 && newData.hasChildren(['at']) && newData.child('at').isNumber() && newData.child('at').val() <= now",
                "at": { ".validate": true },
                "$other": { ".validate": false }
              }
            },
            "lastSeen": { ".validate": "newData.isNumber() && newData.val() <= now" },
            "$other": { ".validate": false }
          }
        }
      }
    },

    "roomPrivate": {
      "$roomId": {
        "cards": {
          "$roundKey": {
            "$uid": {
              ".read": "auth != null && auth.uid === $uid && root.child('rooms').child($roomId).child('members').child($uid).child('status').val() === 'active' && root.child('rooms').child($roomId).child('live/roundKey').val() === $roundKey"
            }
          }
        }
      }
    },

    "userRooms": {
      "$uid": {
        "current": { ".read": "auth != null && auth.uid === $uid" }
      }
    },

    "config": {
      ".read": "auth != null"
    },

    "roomCodes": { ".indexOn": ["expiresAt"] }
  }
}
```

### 6.2 Auditoría punto por punto

| Requisito | Cómo se cumple | Precaución |
|---|---|---|
| **Lectura solo para miembros activos** | `rooms/$roomId/.read` exige `members/{auth.uid}/status === 'active'` y una sala `active` | **Herencia en RTDB:** un `.read` concedido en un nodo cubre **todos** sus hijos y **no puede quitarse más abajo**. Por eso nada sensible (cartones, semillas) vive bajo `rooms/` |
| **Sin enumerar salas** | No existe `.read` en `rooms/` ni en `roomCodes/`: consultas, `shallow` y listados se deniegan. Un `.read: false` en la raíz no protege por sí solo: lo que protege es **no conceder** lectura en ningún ancestro | Prueba N3/N4: también con `?shallow=true` por REST |
| **Solo el cartón propio** | La regla se define en la hoja `cards/$roundKey/$uid`. Leer `cards/$roundKey` (el padre) se deniega porque una lectura de un padre no se concede por permisos de sus hijos | Prueba N5 (padre) y N6 (cartón de otro) |
| **Revocación al abandonar** | Con `status ≠ 'active'` se pierde la lectura de la sala y del cartón | **Verificar en el emulador** que los listeners ya abiertos se cancelan con `permission_denied` cuando cambia el estado (N13). Si no, `leaveRoom` además fuerza la desconexión del lado del cliente; no es un riesgo de datos sensibles, porque el cartón actual de quien sale ya era suyo |
| **Cartones antiguos** | La regla compara `$roundKey` con `live/roundKey`: solo se lee el cartón de la ronda actual | N7 |
| **Nombres** | Los clientes **no escriben nombres**. `renameMember` y `joinRoom` los normalizan con NFC y `trim`: 1-16 caracteres visibles, sin caracteres de control (`\p{Cc}`), de formato (`\p{Cf}`, como el ancho cero) ni `<>`; se colapsan los espacios. Además se escapan al mostrarlos | N9 (escritura directa denegada); pruebas de la función con casos hostiles |
| **Presencia** | El dueño solo escribe `connections/{connId}` con `{at ≤ now}` y `lastSeen`; no acepta campos extra. Un `onDisconnect().remove()` por conexión. **Borrar la propia presencia** está permitido (inofensivo) | N10, N11. Abuso de muchas conexiones falsas: tamaño acotado por la validación; `ensureHost` usa además `lastSeen`; la limpieza recorta las conexiones viejas |
| **Mantenimiento** | `config/maintenance = true` corta lecturas y presencia, y las funciones lo respetan: interruptor de emergencia | N14 |
| **Semillas** | `roomPrivate/$roomId/seeds` no tiene regla de lectura: denegado para todos | N8 |
| **Reglas heredadas en rutas superiores** | El único `.write` concedido está en `presence/$uid`; no hay escrituras en ancestros. `.validate` no se hereda: se define en cada hoja con `$other: false` | Prueba de regresión: cualquier `.read`/`.write` nuevo en `rooms`, `roomPrivate` o en la raíz hace fallar CI (prueba estática que recorre el JSON) |

### 6.3 Normalización de nombres (servidor)

```js
export function normalizeName(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/gu, " ").trim();
  const len = [...s].length;                       // cuenta caracteres reales (emoji = 1)
  if (len < 1 || len > 16 || /[<>]/.test(s)) return null;
  return s;
}
```

### 6.4 Autenticación anónima

- Persistencia `browserLocalPersistence`. Ninguna acción se habilita antes de tener `uid`.
- Límite de Firebase para la creación de cuentas anónimas por IP, más los límites de uso propios (§11.4).
- Las cuentas anónimas inactivas se limpian en una etapa posterior (Identity Platform o un script); no es necesario en la Etapa 1.

### 6.5 Producción

Las reglas de producción **se mantienen en `.read: false, .write: false`** hasta el despliegue autorizado. Durante 1A-1F, `database.rules.json` solo se carga en el emulador.

### 6.6 App Check (se pospone hasta el despliegue)

- Web: proveedor reCAPTCHA Enterprise. Android/Capacitor (futuro): Play Integrity mediante un plugin nativo.
- Se activa primero en modo monitoreo y luego se aplica.
- En los emuladores no se necesita.
- El código queda listo detrás de `config.appCheck.enabled`.

---

## 7. Máquina de estados de rondas

### 7.1 Fases

```
 createRoom ─▶ [lobby] ──newRound(expected=0)──▶ [dealing] ──cartones listos──▶ [playing]
                                                     ▲                            │  ▲
                                   newRound(expected=N)                           │  │ callNumber (si no hay ventanas)
                                                     │                            │  │ claimPrize (abre o usa ventanas)
                                              [finished] ◀──finalizeRound─── [closing]
                                                            (si now ≥ closesAt)   ▲
                                                                                  │
                         último premio con ganador · bola 75 cantada · endRound ──┘
```

| Fase | Qué se permite | Qué se rechaza |
|---|---|---|
| `lobby` | `updateSettings`, `joinRoom`, `newRound` | `callNumber`, `claimPrize` |
| `dealing` | `joinRoom` (cartón desde la semilla), `resumeDealing` | `callNumber`, `claimPrize`, `updateSettings` |
| `playing` | `callNumber` (sin ventanas abiertas), `claimPrize`, `endRound`, `joinRoom` | `updateSettings`, `newRound` |
| `closing` | `claimPrize` **solo en premios con ventana abierta**, `finalizeRound` (si `now ≥ closesAt`), `joinRoom` | `callNumber`, `endRound` (no hace nada), `updateSettings` |
| `finished` | `updateSettings`, `newRound`, `joinRoom` (sin cartón hasta la próxima ronda) | `callNumber`, `claimPrize` |

### 7.2 Tiempos

| Parámetro | Valor | Rango en `config/limits` |
|---|---|---|
| Intervalo mínimo entre bolas | 2 s | 2–30 s |
| Ventana de reclamación (`claimWindowSec`) | 5 s | 3–10 s |
| Ventana final después de la bola 75 (`finalWindowSec`) | 15 s | 10–30 s |
| Margen de cierre manual | 5 s | fijo |
| Reparto "atascado" | 20 s en `dealing` | — |
| Anfitrión ausente | 90 s sin conexiones | 60–300 s |

Todas las horas son del servidor. El cliente muestra las cuentas regresivas usando `.info/serverTimeOffset`.

### 7.3 Casos de cierre

1. **Último premio con ganador:** al registrarse el primer ganador del único premio que seguía `open`, su ventana se abre (`windowClosesAt = now + 5 s`). La ronda pasa a `closing` con `closesAt = max(ventanas abiertas)`. Hasta esa hora se aceptan coganadores de los premios en ventana.
2. **Bola 75:** `callNumber` agrega la bola 75 y pasa a `closing` con `reason: "allBalls"` y `closesAt = now + 15 s`. Durante ese tiempo se aceptan reclamos de cualquier premio no cerrado: si un premio estaba `open`, el primer reclamo abre su ventana, que no puede cerrar después de `closesAt`. Al finalizar, los premios sin ganador quedan "desiertos" en el historial.
3. **Cierre manual (`endRound`):** desde `playing` pasa a `closing` con `closesAt = max(now + 5 s, ventanas abiertas)`. Los reclamos en tránsito alcanzan a confirmarse. Durante el cierre manual se aceptan reclamos en todos los premios no cerrados; uno `open` abre su ventana, que tampoco puede pasar de `closesAt`.
4. **Finalización:** `finalizeRound` solo tiene efecto si `phase === "closing"` y `now ≥ closesAt`. Cierra todas las ventanas, fija `finishedAt` y la fase `finished`. Es idempotente: si ya está `finished`, responde lo mismo. **No hace falta una función programada**:
   - el cliente del anfitrión (con el lock de pestañas) la llama al llegar `closesAt`;
   - si el anfitrión no está, cualquier miembro la llama tras `closesAt + 3 s` + 0–2 s al azar;
   - `newRound` también finaliza primero si la ronda está en `closing` vencido.

### 7.4 `newRound` con un solo toque

El botón "Nueva ronda" se muestra al anfitrión en `finished` (en `closing` aparece deshabilitado con cuenta regresiva). La función ejecuta, en orden y de forma idempotente:

| Paso | Operación | Si se interrumpe aquí |
|---|---|---|
| 0 | Si `phase === "closing"` y `now ≥ closesAt` → transacción `finalizeRound` | Repetir el toque continúa |
| 1 | Si `phase === "finished"` y `roundId === expectedRoundId` → `history/{roundKey}` ← copia de `live.round` (`set` en una ruta fija: el contenido es idéntico en cada reintento porque `live` está congelado) | El historial se escribe en el reintento |
| 2 | Transacción en `seeds/{nextKey}`: crearla si no existe | Una semilla huérfana es inofensiva (la borra la limpieza) |
| 3 | Transacción en `live`: si `roundId === expectedRoundId` y la fase es `lobby` o `finished` → `roundId + 1`, `roundKey`, `phase: "dealing"`, `round` nuevo con `settings = nextSettings` congelado; `scores` se conserva | Si `roundId` ya avanzó, la función responde con el estado actual (`alreadyAdvanced`) **sin hacer nada más** |
| 4 | Leer los miembros `active` y escribir **en una sola actualización multirruta** los cartones `cards/{roundKey}/{uid} = deriveCard(seed, uid)` | `resumeDealing` o un nuevo toque reescriben **los mismos valores** |
| 5 | Transacción en `live`: si `phase === "dealing"` y `roundKey` coincide → `phase: "playing"`, `startedAt` | Igual que el paso 4 |
| 6 | Responder `{roundKey, phase}` **desde el snapshot confirmado** del paso 5 (o del 3 si `alreadyAdvanced`) | — |

**Doble toque o llamadas en paralelo:** solo una pasa la guarda del paso 3; las demás responden `alreadyAdvanced` con el mismo `roundKey`.

**Reparto atascado:** si un cliente ve `phase === "dealing"` por más de 20 s, llama a `resumeDealing({roomId, roundKey})`, que repite los pasos 4 y 5.

---

## 8. Gestión de empates y premios

### 8.1 Premios

| Premio | Porotos (inicial) | Límite del servidor | Patrón |
|---|---|---|---|
| Figura 1 | **50** | 10–200, múltiplo de 10 | 1 a 4 celdas más la ⭐ |
| Figura 2 | **100** | 10–300, múltiplo de 10 | 1 a 24 celdas |
| Cartón lleno | **300** | 50–1.000, múltiplo de 10 | Las 24 celdas |

Reglas:
- Celdas `{c, r}` enteras entre 0 y 4, sin repetidos. La central siempre está marcada.
- Nombres de figura de 1 a 28 caracteres, normalizados como los nombres de jugador.
- Los valores se congelan en `live.round.settings` al repartir.
- Un mismo jugador puede ganar varios premios distintos en una ronda.

### 8.2 Política `sameBall` con ventanas

Estados de cada premio: `open` → `window` → `closed`.

| Estado del premio | Reclamo válido* de X | Efecto |
|---|---|---|
| `open` | — | `status = "window"`, `ball = calledCount`, `windowClosesAt = min(now + claimWindowSec, closing.closesAt si existe)`, `winners[X] = points`, `scores[X] += points` |
| `window` y `now < windowClosesAt` y X no ganó aún | — | `winners[X] = points`, `scores[X] += points` (**premio completo** para cada coganador; son porotos sin pozo que repartir) |
| `window` y X ya ganó | — | Sin cambios; respuesta `alreadyAwarded: true` (idempotente) |
| `window` y `now ≥ windowClosesAt` | — | El callback cierra la ventana (`closed`) y **rechaza** |
| `closed` | — | Rechazo `prize-closed` |

\* **Reclamo válido:** X es miembro activo; `roundKey` coincide; la fase es `playing` o `closing` (en `closing` solo con el premio en `window`, salvo en los casos 2 y 3 de §7.3); y el patrón está completo con el cartón privado de X y `round.called`.

**Garantía de "misma bola":** mientras cualquier premio está en `window`, **`callNumber` se rechaza** con `claim-window-open` y `retryAfter`. Así, todos los reclamos aceptados en una ventana se validan con exactamente las mismas bolas: **ganan todos los que completaron con la bola de la ventana o antes y reclamaron a tiempo**. El auto-cantado se pausa solo y la interfaz muestra "¡Revisen sus cartones! 5…4…3".

**Ventanas de premios distintos:** pueden estar abiertas a la vez (Figura 1 y Figura 2 con la misma bola). `callNumber` espera a que cierren todas. Si ninguna premia el último premio pendiente, la ronda sigue en `playing`.

**Cierre de las ventanas:** se hace de forma perezosa, dentro de la siguiente transacción que toque `live` (`callNumber`, `claimPrize` o `finalizeRound`) con `now ≥ windowClosesAt`. No hace falta ningún temporizador en el servidor.

### 8.3 Concurrencia: por qué no se duplican premios

- Todas las decisiones ocurren dentro de la transacción sobre `live`, que RTDB serializa: si dos reclamos llegan juntos, uno se reejecuta sobre el resultado del otro.
- Hay una guarda por jugador (`winners[X]` existe → sin cambios) y una por tiempo (`windowClosesAt`).
- El callback es una **función pura** `applyClaim(live, {uid, type, card}, now)` de `transitions.js`, probada de forma unitaria con todas las combinaciones.
- **Tolerancia de reloj:** `now` se toma de la instancia de la función antes de la transacción. Entre instancias puede haber diferencias de milisegundos, aceptables para una ventana de 5 s. Queda documentado.

---

## 9. Reconexión y recuperación

### 9.1 Reconexión del jugador

| Escenario | Mecanismo | Resultado esperado |
|---|---|---|
| Corte de red breve | El SDK reconecta los listeners. Al recibir `.info/connected = true`, el controlador crea una **nueva** `connections/{connId}` con `onDisconnect().remove()` y actualiza `lastSeen` | Estado al día sin intervención |
| Recarga, cierre de app o reinicio | Auth restaura el `uid` → lectura de `userRooms/{uid}/current` → `joinRoom({code})` idempotente → `attach(roomId)` | Mismo jugador, mismos porotos, cartón de la ronda actual (o "Repartiendo…"), fase actual |
| Reconexión durante `dealing` | El listener del cartón espera `cards/{roundKey}/{uid}`; si tarda más de 20 s, `resumeDealing` | Recibe su cartón nuevo |
| Reconexión durante `closing` o `finished` | Se muestran los resultados de forma **estática** (sin repetir la celebración) | Sin pantallas duplicadas |
| Marcas del cartón | `localStorage["bf:marks:{roomId}:{roundKey}"]`; en modo Automático se recalculan desde `called`; se descartan las de otras rondas | Se restauran |
| La sala expiró, o el jugador salió o fue removido | `joinRoom` responde `not-found`/`failed-precondition` → se limpia `current` y se va al inicio | Sin estados zombis |

### 9.2 Patrón de transacción (obligatorio en todas las funciones)

```js
// Esquema — no implementado
const now = Date.now();                                    // fuera del callback
const result = await liveRef.transaction((cur) => {
  if (cur === null) return null;                           // 1.ª pasada sin caché: no abortar; el servidor reintenta con el valor real
  const live = normalizeLive(cur);
  const next = applyClaim(live, { uid, type, card }, now); // pura: devuelve objeto o ABORT
  return next === ABORT ? undefined : next;
}, undefined, /* applyLocally */ false);

const snap = normalizeLive(result.snapshot.val());
if (snap === null) throw new HttpsError("not-found", "Sala no existe");
// La respuesta sale SOLO de lo confirmado:
const won = snap.round.prizes[type]?.winners?.[uid] !== undefined;
return { won, points: won ? snap.round.settings[keyOf(type)].points : 0,
         prizeStatus: snap.round.prizes[type].status, roundKey: snap.roundKey, rev: snap.rev };
```

Reglas del patrón:
- Nada de E/S, `Date.now()`, variables externas mutables ni logs con efectos dentro del callback.
- La aleatoriedad de `callNumber` es la única excepción: se usa un RNG inyectable; la bola efectivamente cantada se toma del snapshot.
- Si `committed === false` (abortado), la respuesta igualmente se arma desde `result.snapshot` y explica el motivo (`prize-closed`, `pattern-incomplete`, etc.). El motivo se recalcula con la misma función pura sobre el snapshot.

### 9.3 Cartones deterministas

```
seed      = 32 bytes aleatorios por ronda, en roomPrivate/{roomId}/seeds/{roundKey} (nadie los lee)
stream    = HMAC-SHA256(seed, uid || ":" || contador)       // bytes pseudoaleatorios reproducibles
deriveCard(seed, uid) = para cada columna B-I-N-G-O, elegir 5 números distintos de su rango
                        usando muestreo por rechazo sobre `stream` (sin sesgo de módulo)
```

Propiedades:
- **Reproducible:** reintentos, `resumeDealing` y llegadas tardías dan el mismo cartón.
- **Secreto:** sin la semilla no se puede predecir el cartón de otro jugador.
- **Sin estado intermedio peligroso:** escribir el cartón dos veces deja el mismo valor.

### 9.4 Fallas a mitad de una operación

| Operación | Punto de falla | Estado resultante | Recuperación |
|---|---|---|---|
| `createRoom` | Tras escribir la sala `pending`, antes de reservar el código | Sala `pending` sin código, invisible | La función reintenta la reserva hasta 5 veces; si falla, borra la sala. `cleanupRooms` borra las `pending` de más de 10 min. Respuesta de error clara al cliente |
| `createRoom` | Tras reservar el código, antes de activar la sala | El código apunta a una sala `pending` | `joinRoom` rechaza las salas `pending`. Al reintentar, el cliente recibe una sala nueva y la limpieza elimina la anterior |
| `joinRoom` | Tras la transacción de `members`, antes de `userRooms` o del cartón | Miembro activo sin puntero de reconexión o sin cartón | `joinRoom` es idempotente: el reintento o la reconexión completan lo que falta |
| `newRound` | Cualquier paso (§7.4) | Seguro en cada paso | Repetir el toque o `resumeDealing` |
| `history` | Tras `finished`, antes de escribirse | Ronda terminada sin historial | `newRound` lo escribe en su paso 1 antes de reiniciar |
| `claimPrize` | Antes de confirmar | Nada cambió | El cliente puede reintentar mientras la ventana siga abierta |
| `claimPrize` | Confirmada, pero la respuesta no llegó al cliente | Premio otorgado | El reintento responde `alreadyAwarded: true`; la interfaz además lo ve por el listener |
| `callNumber` | Confirmada, sin respuesta | Bola cantada | El auto-cantado relee `calledCount`: el reintento con el `expectedCount` antiguo se rechaza y no hay bola extra |

**Reintentos del cliente (`api.js`):**
- Máximo 2 reintentos con espera creciente, solo ante errores `unavailable` o `deadline-exceeded`.
- Nunca se reintentan `permission-denied` ni `invalid-argument`.
- Las funciones son idempotentes, así que un reintento no causa daño.

### 9.5 Dos pestañas con el mismo usuario

| Aspecto | Diseño |
|---|---|
| Presencia | Una conexión por pestaña; el usuario está en línea si tiene ≥1 conexión. Cerrar una pestaña no lo desconecta |
| Auto-cantado y finalización | `navigator.locks.request("bf:host:{roomId}")`: solo la pestaña que tiene el lock ejecuta los temporizadores; al cerrarla, otra lo toma. Si el navegador no soporta Web Locks, se usa `BroadcastChannel` con elección de líder simple |
| Reclamos | Ambas pestañas pueden pulsar "¡CANTAR!": la idempotencia del servidor da un único premio |
| Marcas | Se comparten por `localStorage` (evento `storage`) |
| Celebraciones | Cada pestaña deduplica las suyas; ver §9.7 |

### 9.6 Traspaso de anfitrión

- Cada cliente observa `presence/{hostUid}`. Si no hay conexiones y `lastSeen` es de hace más de 90 s, llama a `ensureHost` (con 0–3 s al azar para no llamar todos a la vez).
- El servidor verifica la condición **con sus propios datos**. Si se cumple, en una transacción sobre `members` y `meta` asigna el rol al miembro activo **con conexiones** de `joinedAt` más antiguo. Es idempotente: si ya hay un anfitrión conectado, no hace nada.
- Si el anfitrión original vuelve, sigue como jugador con sus porotos. El nuevo anfitrión puede devolverle el rol (función futura; en esta etapa no se incluye).
- El auto-cantado del anfitrión saliente se detiene porque ya no tiene el rol; el entrante lo inicia manualmente (no se reanuda solo).

### 9.7 Listeners únicos y efectos sin repetición

- `RoomController.attach(roomId)` abre exactamente 6 listeners: `meta`, `members`, `presence`, `live`, `history` (los últimos 10 por `limitToLast`) y `.info/connected`, más 1 listener de cartón por `roundKey`.
- `attach` con la misma sala no hace nada; con otra sala, primero ejecuta `detach`. Un contador interno se expone como `window.__bf.listeners`, solo en el modo de prueba.
- `render(view)` es puro. Las pantallas se eligen por `phase`, sin navegación por eventos y sin `inGame`.
- **Efectos:**
  - `effects.js` compara el estado anterior con el nuevo **dentro de la misma sesión de página** y emite efectos solo por transiciones observadas en vivo, como "nuevo ganador `${roundKey}:${type}:${uid}`", "inicio de ronda `${roundKey}`" o "fin de ronda".
  - Las claves ya emitidas se guardan en `sessionStorage["bf:fx:{roomId}"]` (solo las de la `roundKey` actual).
  - Así, al recargar o reconectar **no se repiten** el confeti, la voz ni la música.
  - En la primera carga se muestran los resultados de forma estática.

### 9.8 Pérdida de identidad por borrar los datos del navegador

| Consecuencia | Tratamiento en la Etapa 1 |
|---|---|
| Nuevo `uid` → entra como jugador nuevo con 0 porotos | Se informa en la interfaz ("Tus porotos se guardan en este dispositivo") |
| El miembro antiguo queda como "fantasma" ocupando un cupo | Pasa a mostrarse como **ausente** tras 10 min sin conexiones; el anfitrión puede liberarlo con `removeMember` (no hay traspaso de porotos) |
| El anfitrión pierde su identidad | `ensureHost` traspasa el rol a los 90 s |
| Recuperación real | Se pospone a la "identidad recuperable" (vincular una cuenta). **Opción a decidir:** un código de recuperación por sala, para que el anfitrión revincule el puesto del fantasma al nuevo `uid` (es recuperar la identidad, no transferir porotos) |

---

## 10. Plan de pruebas

Todas las pruebas automáticas corren en el **Emulator Suite**, sin Blaze. El "modo prueba" (intervalos cortos, inyección de fallas, cartones forzados) **solo se activa si `process.env.FUNCTIONS_EMULATOR === "true"`**. Una prueba verifica que en producción esté inerte.

### 10.1 Pruebas unitarias (puras, sin emulador)

- `bingo-core`: patrones, validación de figuras y normalización de `live` con nodos ausentes.
- `transitions`: `applyClaim`, `applyCall`, `applyFinalize`, `applyNewRound` y `applyEndRound`, con tablas de casos que cubren todas las filas de §7.1, §7.3 y §8.2.
- `cards`: determinismo (misma semilla y `uid` dan el mismo cartón), rangos por columna, sin repetidos y distribución sin sesgo (prueba estadística simple con 10.000 cartones).
- `names`: casos hostiles (solo espacios, ancho cero, RTL, emoji, `<script>`, 17 caracteres, caracteres de control).

### 10.2 Pruebas de reglas (`@firebase/rules-unit-testing`)

**Deben permitirse:**
- **R1:** un miembro activo lee `meta`, `members`, `presence`, `live` y `history`.
- **R2:** lee su cartón de la `roundKey` actual.
- **R3:** escribe su `connections/{connId}` válida y su `lastSeen`.
- **R4:** borra su propia conexión.
- **R5:** lee `userRooms/{suUid}/current`.
- **R6:** un usuario autenticado lee `config`.

**Deben denegarse:**
| # | Intento |
|---|---|
| N1 | Sin autenticación: cualquier ruta |
| N2 | Autenticado no miembro; miembro con `status` `left` o `removed`; sala `pending` |
| N3 | Listar `rooms/`, por SDK y por REST con `?shallow=true` |
| N4 | Leer o listar `roomCodes/` |
| N5 | Leer el padre `cards/{roundKey}` |
| N6 | Leer el cartón de otro miembro |
| N7 | Leer el **cartón propio de una ronda anterior** |
| N8 | Leer `seeds/` |
| N9 | Cualquier escritura en `meta`, `members` (incluido el propio nombre), `live`, `history`, `roomPrivate`, `userRooms`, `roomCodes`, `rateLimits` y `config`, **también por parte del anfitrión** |
| N10 | Presencia de otro `uid`; `connId` de 3 o de 100 caracteres; `at` en el futuro; campos extra |
| N11 | Escribir presencia en una sala de la que no se es miembro, o después de salir |
| N12 | Espacios reservados (`profiles`, `users`, `xpEvents`, `inventory`, `catalog`, `purchases`, `publicRooms`, `tournaments`) |
| N13 | **Revocación:** con un listener abierto sobre `rooms/{roomId}` y sobre el cartón, el miembro pasa a `left` → se recibe `permission_denied` y no llegan más datos (si RTDB no cancelara, se documenta el comportamiento y se aplica la mitigación de §6.2) |
| N14 | Con `config/maintenance = true`: se deniegan la lectura de la sala y la presencia |
| N15 | **Prueba estática:** el JSON de reglas no contiene `.read`/`.write` en la raíz ni en `rooms`, `roomPrivate`, `roomPrivate/$roomId` o `cards/$roundKey` (protege contra regresiones por herencia) |

### 10.3 Pruebas de funciones (integración en el emulador)

| # | Caso | Esperado |
|---|---|---|
| F1 | Sin autenticación; en mantenimiento | `unauthenticated` / `unavailable` |
| F2 | Colisión de código forzada (RNG inyectado) | Reintenta; la sala existente queda intacta; el código tiene 5 caracteres del alfabeto |
| F3 | **Falla inyectada en `createRoom`** entre la sala y el código, y entre el código y la activación | Sin salas activas a medias; `joinRoom` rechaza las `pending`; la limpieza las elimina |
| F4 | `joinRoom` ×31 en paralelo sobre una sala vacía | Exactamente 30 miembros; uno con `resource-exhausted` |
| F5 | `joinRoom` repetido por el mismo `uid` | Mismo miembro, porotos y cartón |
| F6 | **Falla inyectada en `joinRoom`** tras la transacción de miembros | El reintento completa `userRooms` y el cartón |
| F7 | Un jugador (no anfitrión) llama `newRound`, `callNumber`, `endRound`, `updateSettings` o `removeMember` | `permission-denied` |
| F8 | `updateSettings` en `dealing`, `playing` o `closing`; puntos fuera de rango; Figura 1 con 5 celdas | Rechazo |
| F9 | `newRound` ×5 en paralelo | `roundId` +1 exacto; 4 respuestas `alreadyAdvanced` con el mismo `roundKey` |
| F10 | **Falla inyectada en `newRound`** en cada paso (0 a 5), seguida de un reintento o de `resumeDealing` | Termina en `playing`; cartones idénticos a los de una ejecución sin falla; `history` de la ronda anterior presente una vez |
| F11 | `resumeDealing` ×3 en paralelo durante `dealing` | Mismos cartones; una transición a `playing` |
| F12 | `callNumber` ×10 en paralelo con el mismo `expectedCount` | 1 bola nueva |
| F13 | `callNumber` con una ventana abierta | `claim-window-open` con `retryAfter` |
| F14 | `callNumber` con intervalo menor al mínimo; en `closing`; después de la bola 75 | Rechazo |
| F15 | `claimPrize` con el patrón incompleto, con una `roundKey` anterior o con el premio `closed` | Rechazo; `scores` intactos; la respuesta explica el motivo |
| F16 | **Dos reclamos simultáneos válidos** de la Figura 1 | 2 ganadores × 50; ventana abierta 5 s |
| F17 | Tercer reclamo válido a los 4,9 s (reloj inyectado) y cuarto a los 5,1 s | El tercero gana; el cuarto se rechaza |
| F18 | **Empate en el último premio:** 2 reclamos simultáneos de cartón lleno siendo el único premio abierto | Ambos ganan 300; `phase: closing`; tras `finalizeRound` (a los 5 s) → `finished` |
| F19 | **Reclamo simultáneo con el cierre:** `claimPrize` y `finalizeRound` en paralelo justo en `closesAt` ± 50 ms | Resultado coherente con `now` frente a `closesAt`: nunca un premio después de `finished` y nunca una ronda cerrada que deje fuera un reclamo confirmado |
| F20 | Bola 75 → reclamos durante los 15 s → `finalizeRound` | Premios a tiempo otorgados; premios abiertos marcados "desiertos" |
| F21 | `endRound` con una ventana abierta | `closesAt` respeta la ventana; los reclamos en tránsito se confirman |
| F22 | El mismo jugador reclama dos veces; reintento tras una respuesta perdida (simulada) | Un solo premio; `alreadyAwarded: true` |
| F23 | Invariante de puntaje | `scores[uid]` = Σ `winners[uid]` en `history` + ronda actual |
| F24 | `ensureHost` con el anfitrión conectado; con el anfitrión sin conexiones por más de 90 s; llamadas en paralelo | Sin cambio / un solo traspaso / idempotente |
| F25 | `removeMember` | El cupo se libera; el removido pierde la lectura (N2) |
| F26 | `finalizeRound` antes de `closesAt` | `{pending, closesAt}` sin cambios |
| F27 | Modo prueba en un entorno sin la variable `FUNCTIONS_EMULATOR` | Intervalos y ventanas normales; inyección de fallas ignorada |

### 10.4 Prueba automática de resistencia: 12 rondas (`tests/soak/twelve-rounds.test.js`)

1 anfitrión + 5 bots con el SDK cliente contra los emuladores, en modo prueba (intervalo de 50 ms, ventanas de 300 ms).

| Ronda | Inyección |
|---|---|
| 1 | Ronda normal |
| 2 | `newRound` doble (dos llamadas simultáneas) |
| 3 | Un bot hace `goOffline` durante 10 bolas y luego `goOnline` |
| 4 | **Empate** en la Figura 1 con cartones forzados |
| 5 | **Falla a mitad del reparto** (paso 4) → `resumeDealing` desde un bot |
| 6 | **Empate en el último premio** (cartón lleno) y reclamo concurrente con `finalizeRound` |
| 7 | **Dos clientes con el mismo `uid`** (dos instancias de la app): uno se desconecta; el otro sigue y reclama |
| 8 | El **anfitrión se desconecta** por más de 90 s (reloj inyectado) → traspaso → el nuevo anfitrión termina la ronda |
| 9 | Un bot se **reconecta justo durante `newRound`** (entre los pasos 3 y 5) |
| 10 | Se une un bot nuevo a mitad de ronda; se cantan las 75 bolas sin premio de cartón lleno → ventana final |
| 11 | Cierre manual con una ventana abierta |
| 12 | Ronda normal; el anfitrión original (ya como jugador) gana un premio |

**Afirmaciones después de cada ronda:**
- `roundId` = número de ronda; `rev` y `roundId` nunca retroceden.
- Exactamente un cartón por miembro activo en la `roundKey`, igual a `deriveCard(seed, uid)`.
- `called` sin repetidos (valores 1-75).
- Cada ganador tiene el patrón completo con las bolas hasta `prize.ball`, y todos los ganadores de un premio comparten `ball`.
- Invariante de puntaje (F23).
- Ningún bot salió de la sala salvo por inyección; ningún miembro duplicado.
- `history/{roundKey}` existe exactamente una vez por ronda terminada.

### 10.5 Prueba E2E (Playwright, emuladores + Hosting local)

3 contextos de navegador (anfitrión, jugador A y jugador B) más una segunda pestaña de A; perfiles de celular (viewport de Pixel/iPhone) y de escritorio; `--trace off`.

| Paso | Acción | Verificación |
|---|---|---|
| 1 | Crear sala, compartir el código, unirse | Lobby con 3 jugadores |
| 2 | 10 rondas con auto-cantado en modo prueba | Un toque en "Nueva ronda" por ronda; los mismos jugadores; cartón nuevo distinto del anterior |
| 3 | Ronda 2: doble clic en "Nueva ronda" | +1 ronda |
| 4 | Ronda 3: B queda sin conexión 15 s (`setOffline`) | Al volver, todo al día |
| 5 | Ronda 4: recarga de A durante `dealing` | A recupera su cartón nuevo |
| 6 | Ronda 5: empate forzado; A y B pulsan "¡CANTAR!" a la vez | Ambos ganan; **una sola celebración** por pestaña |
| 7 | Ronda 6: segunda pestaña de A abierta; se cierra la primera | A sigue en línea; sin traspaso de anfitrión ni duplicados |
| 8 | Ronda 7: recarga del anfitrión durante `playing` | Recupera el rol; el auto-cantado no duplica bolas |
| 9 | Ronda 8: recarga de B durante `closing` | Resultados estáticos, sin confeti repetido |
| 10 | Todas las rondas | `__bf.listeners` constante; música de inicio una vez por ronda; sin errores en la consola; diseño usable a 360 px y a 1280 px |

### 10.6 Prueba manual de 10 rondas (`docs/PRUEBA-MANUAL-10-RONDAS.md`)

Se ejecuta **en local**: emuladores + Hosting local expuestos en la red Wi-Fi de la casa (`--host 0.0.0.0`). Así se prueba con teléfonos reales **sin desplegar ni pagar**. Equipos: 4 teléfonos (uno de gama baja; Android y, si se puede, iPhone) y 1 computador.

| Ronda | Acción | Esperado |
|---|---|---|
| 1 | Normal | OK |
| 2 | El anfitrión toca "Nueva ronda" dos veces | Una ronda |
| 3 | Modo avión 20 s en un teléfono | Vuelve al día |
| 4 | Bloquear la pantalla 2 min | Ídem |
| 5 | Cerrar la app y volver a abrirla | Vuelve a la sala sin código |
| 6 | Empate: el facilitador fuerza cartones con el modo prueba; dos jugadores pulsan a la vez | Ambos ganan |
| 7 | Abrir la app en dos pestañas en el computador y cerrar una | Sin traspaso; sin duplicados |
| 8 | El anfitrión cierra la app por más de 90 s | Traspaso |
| 9 | Recargar durante "Repartiendo cartones" | Cartón recibido |
| 10 | Normal + revisión del marcador en todos los equipos | Porotos idénticos y correctos |

Para cada ronda se registra: hora, ganadores, porotos y anomalías (con captura de pantalla).

### 10.7 Controles de CI (sin costo en repos públicos; en repos privados consumen minutos gratuitos de GitHub Actions)

- Búsqueda de términos prohibidos: `grep -rniE "apuesta|saldo|pozo|recarg|HOST_PASSWORD" public functions shared` → vacío.
- Hash idéntico de las 3 copias de `bingo-core.js`.
- `tsc --noEmit` (verificación de tipos con JSDoc), ESLint.
- Pruebas unitarias, de reglas y de funciones, y la de 12 rondas, en el emulador. La E2E puede correr en CI o de forma manual antes de cada entrega.

---

## 11. Costos y dependencias

> Los precios cambian. Las cifras son **referencias a verificar** en la página de precios de Firebase y Google Cloud **antes** de activar Blaze. **Ningún rango es un límite garantizado.** Las alertas de presupuesto **avisan, pero no detienen** el gasto.

### 11.1 Sin Blaze: desarrollo y pruebas (entregas 1A–1F)

| Componente | Costo |
|---|---|
| Firebase Emulator Suite (Auth, RTDB, Functions, Hosting) | US$0: corre en su computador |
| Node.js LTS, `firebase-tools`, Java JDK (las versiones recientes de `firebase-tools` piden **JDK 21**; verificar), Vitest, `@firebase/rules-unit-testing`, Playwright | US$0 (software libre) |
| GitHub Actions | US$0 en repos públicos; en privados, dentro de los minutos gratuitos mensuales |
| Prueba manual con teléfonos reales | US$0 (red local) |
| Claude Code | Su plan actual; entregas pequeñas para limitar el uso (§12) |

### 11.2 Requiere Blaze: despliegue en producción (fuera de esta fase, con autorización aparte)

| Servicio | Por qué | Costo variable (referencia) | Riesgo |
|---|---|---|---|
| Cloud Functions (2.ª gen., corre sobre Cloud Run) | Toda la lógica de juego | Cuota gratuita mensual de solicitudes, CPU y memoria; después, pago por uso | Un abuso (bots) genera invocaciones; mitigado con límites, App Check y `maxInstances` |
| Cloud Build | Construye cada despliegue de funciones | Minutos de compilación gratuitos al mes; después, por minuto | Bajo; depende de la frecuencia de despliegues |
| Artifact Registry | Guarda las imágenes de las funciones | Cuota gratuita pequeña de almacenamiento; luego por GB al mes | **Crece con cada despliegue.** Mitigación: política de limpieza de imágenes antiguas |
| Realtime Database (en Blaze) | Estado del juego | Cuota gratuita de almacenamiento y de descarga; luego por GB | La descarga crece con jugadores × bolas × tamaño de los cambios; mitigado con listeners por subnodo y nodos pequeños |
| Cloud Logging | Logs de funciones | Cuota gratuita de ingesta mensual | Logs excesivos; mitigado con nivel `info` y sin volcar objetos grandes |

### 11.3 Opcional o posponible

| Servicio | Recomendación | Costo |
|---|---|---|
| `cleanupRooms` programada (Cloud Scheduler) | Posponer o reemplazar por **limpieza oportunista**: cada `createRoom` borra hasta 5 salas expiradas. Si se programa, una sola tarea diaria | Scheduler incluye pocas tareas gratuitas por cuenta de facturación; luego un monto fijo por tarea al mes |
| App Check con reCAPTCHA Enterprise | Activarlo en el despliegue, en modo monitoreo | Cuota gratuita mensual de evaluaciones; luego por cada 1.000 |
| `minInstances` | **No usar** al principio (cobra aunque no haya uso) | Monto fijo mensual por instancia |
| Secret Manager | **No necesario**: las semillas viven en RTDB sin lectura de clientes | — |
| Identity Platform | Posponer | Cuota gratuita amplia; verificar |
| Dominio propio | Opcional | ~CLP 10.000–15.000/año (`.cl`) |

### 11.4 Controles de abuso y de gasto (diseñados ahora, activos al desplegar)

| Control | Valor inicial |
|---|---|
| `createRoom` | 10/hora por `uid`; 30/hora por IP (con hash); máximo 3 salas activas por `uid` |
| `joinRoom` | 20 intentos/hora por `uid` y 60/hora por IP; contra la fuerza bruta de códigos (≈28 millones de combinaciones con 5 caracteres) |
| `callNumber` | ≥2 s entre bolas por sala |
| `claimPrize` | 10/min por `uid` y sala |
| `maxInstances` | 10 por función (20 en `claimPrize`) |
| Tamaño | 30 jugadores/sala; nodos acotados por validación |
| Vencimiento | Salas a 24 h; `pending` a 10 min |
| **Interruptor de emergencia** | `config/maintenance = true` (escrito con la consola o un script de administración): reglas y funciones dejan de servir de inmediato |
| Alertas de presupuesto | US$1, US$5, US$10 y US$25, por correo. **Solo avisan** |
| Corte automático (opcional, más adelante) | Presupuesto → Pub/Sub → función que activa el modo mantenimiento. Desactivar la facturación por completo es posible, pero detiene todo el proyecto; solo como último recurso |
| Monitoreo | Panel de uso de RTDB y Functions revisado a diario la primera semana |

**Estimación orientativa, no garantizada:** con uso familiar (decenas de salas por semana), el consumo debería quedar dentro de las cuotas gratuitas, con un costo cercano a cero más centavos de almacenamiento de imágenes. **El riesgo real de costo es el abuso**, no el uso normal. Por eso los controles anteriores se consideran obligatorios antes de desplegar.

### 11.5 Dependencias

| Dependencia | Entrega | Requiere pago |
|---|---|---|
| Node.js LTS (20 o 22), npm | 1A | No |
| `firebase-tools` (CLI) | 1A | No |
| Java JDK (21 recomendado) para los emuladores | 1A | No |
| `firebase` (SDK web, con versión fija) | 1B | No |
| `firebase-admin`, `firebase-functions` (v2), `zod` | 1C | No |
| Vitest, `@firebase/rules-unit-testing` | 1A–1B | No |
| Playwright | 1F | No |
| TypeScript (solo para `tsc --noEmit`), ESLint | 1A | No |
| Proyecto Firebase `bingo-familiar-a3587` | Despliegue | Blaze en el despliegue |

---

## 12. Plan de implementación por entregas

**Forma de trabajo con Claude Code para minimizar el costo:**
- Una entrega = una rama y un PR pequeño (orientativamente <600 líneas de cambio).
- Pruebas primero; sesiones acotadas a una entrega.
- Esta especificación se usa como referencia, para no tener que volver a analizar el contexto.
- No se avanza sin su aprobación de la entrega anterior.

### 1A — Preparación del proyecto y pruebas locales
| | |
|---|---|
| **Crear** | `package.json` (raíz, solo desarrollo), `firebase.json` (emuladores, hosting `public/`, database, functions), `.firebaserc`, `.gitignore`, `shared/bingo-core.js` (esqueleto), `scripts/sync-shared.mjs`, `tests/unit/smoke.test.js`, `.github/workflows/tests.yml`, `docs/DESARROLLO-LOCAL.md` |
| **Mover** | `index.html`, `manifest.json` e íconos a `public/` (sin cambiar su contenido) |
| **Dependencias** | `firebase-tools`, Vitest, ESLint, TypeScript; JDK y Node en la máquina |
| **Riesgos** | Diferencias de versión de Java o Node; rutas relativas al mover a `public/` |
| **Pruebas obligatorias** | Los emuladores arrancan; Hosting local sirve la app actual igual que antes; la prueba de humo pasa en CI |
| **Aprobación** | Usted levanta `firebase emulators:start` siguiendo `DESARROLLO-LOCAL.md` y ve la app |
| **Para avanzar** | CI en verde; la app se ve igual |
| **Blaze** | No |

### 1B — Autenticación, modelo de datos y reglas
| | |
|---|---|
| **Crear** | `database.rules.json`, `tests/rules/*.test.js` (R1–R6, N1–N15), `public/js/firebase.js`, `public/js/auth.js`, `docs/MODELO-DATOS.md`, `docs/SEGURIDAD.md` |
| **Modificar** | `public/index.html`: cargar los módulos, iniciar sesión anónima, **eliminar `HOST_PASSWORD`**, el modal de clave y `checkPassword` |
| **Dependencias** | `firebase` (SDK web), `@firebase/rules-unit-testing` |
| **Riesgos** | Que la herencia de reglas se rompa en cambios futuros (cubierto por N15); que la revocación de listeners difiera de lo esperado (N13) |
| **Pruebas obligatorias** | Todas las R y N; `grep` de `HOST_PASSWORD` vacío |
| **Aprobación** | 100 % de las pruebas de reglas en verde; reporte de N13 |
| **Para avanzar** | Reglas aprobadas por usted (texto final) |
| **Blaze** | No |

### 1C — Creación de salas, unión y recuperación
| | |
|---|---|
| **Crear** | `functions/package.json`, `functions/index.js`, `functions/src/rooms.js`, `functions/src/lib/{rateLimit,names,errors,guards,cards}.js`, `functions/shared/`, `public/js/api.js`, `public/js/storage.js`, `tests/functions/rooms.test.js`, `tests/unit/{names,cards}.test.js` |
| **Modificar** | `public/index.html`: crear y unirse vía funciones; quitar el input "saldo inicial"; reconexión con `userRooms` |
| **Dependencias** | `firebase-admin`, `firebase-functions`, `zod` |
| **Riesgos** | Colisiones de código (F2); fallas parciales (F3, F6); fuerza bruta de códigos (límites) |
| **Pruebas obligatorias** | F1–F7, F24, F25, F27; unitarias de nombres y cartones |
| **Aprobación** | Crear, unirse, recargar y volver a la misma sala en el emulador desde 2 navegadores |
| **Para avanzar** | Funciones de sala aprobadas |
| **Blaze** | No (Functions emulator) |

### 1D — Motor de bingo, porotos y validación de premios
| | |
|---|---|
| **Crear** | `functions/src/{rounds,claims}.js`, `functions/src/lib/transitions.js`, `functions/src/lib/history.js`, `tests/unit/transitions.test.js`, `tests/functions/{rounds,claims}.test.js` |
| **Modificar** | `shared/bingo-core.js` (patrones, `normalizeLive`); `public/index.html`: editor de figuras con porotos 50/100/300 y sus límites; **eliminar apuesta, pozo, recarga, overlay de apuesta y chat**; la pestaña "Saldos" pasa a ser "Marcador"; `public/manifest.json` (descripción sin "apuestas") |
| **Riesgos** | Lógica de ventanas (§8.2); tolerancia de reloj; tamaño de `live` |
| **Pruebas obligatorias** | Unitarias de transiciones (todas las filas de §7 y §8); F8, F12–F23, F26 |
| **Aprobación** | Una ronda completa en el emulador con empate y ventana visible |
| **Para avanzar** | Motor aprobado; búsqueda de términos prohibidos vacía |
| **Blaze** | No |

### 1E — Ciclo de rondas, reconexión y listeners únicos
| | |
|---|---|
| **Crear** | `public/js/{room-controller,state,effects,auto-caller}.js`, `public/js/ui/{home,lobby,game,results,scoreboard,strings}.js`, `tests/unit/{state,effects}.test.js`, `tests/functions/dealing.test.js` |
| **Modificar** | `public/index.html`: reemplazar `enterGame`, `goLobby`, `inGame`, `newGame`, `setupGame` y `fbChat` por `RoomController` + `render(view)`; presencia por conexión; Web Locks; `newRound` de un toque |
| **Riesgos** | Regresiones visuales (se mantiene el diseño actual: el rediseño es de la Etapa 2); diferencias entre navegadores con Web Locks (alternativa con `BroadcastChannel`) |
| **Pruebas obligatorias** | F9–F11; unitarias de `state` y `effects` (sin repetición tras recargar); listeners constantes en 10 rondas simuladas |
| **Aprobación** | 3 rondas seguidas en el emulador con recarga y dos pestañas, sin duplicados |
| **Para avanzar** | Ciclo aprobado |
| **Blaze** | No |

### 1F — Pruebas completas, costos y preparación del despliegue
| | |
|---|---|
| **Crear** | `tests/soak/twelve-rounds.test.js`, `tests/e2e/ten-rounds.spec.js`, `docs/PRUEBA-MANUAL-10-RONDAS.md`, `docs/DESPLIEGUE.md` (lista de verificación, Blaze, alertas, App Check, restricción de la API key, reversión), `docs/COSTOS.md`, `functions/src/cleanup.js` (limpieza oportunista; la programada queda opcional) |
| **Modificar** | `README.md` |
| **Dependencias** | Playwright |
| **Riesgos** | Pruebas inestables por tiempos (se usa reloj inyectado y modo prueba); diferencias en teléfonos reales |
| **Pruebas obligatorias** | Todas: unitarias, R/N, F1–F27, 12 rondas, E2E de 10 rondas, manual de 10 rondas en red local |
| **Aprobación** | Criterios de §14 cumplidos; registro de la prueba manual firmado por usted |
| **Para avanzar** | **Autorización separada** para el despliegue (Blaze, App Check, Hosting, reglas de producción) |
| **Blaze** | No para 1F. **Sí para el despliegue posterior** |

---

## 13. Riesgos y reversión

### 13.1 Riesgos principales

| Riesgo | Probabilidad | Impacto | Mitigación |
|---|---|---|---|
| Error en la lógica de ventanas o de cierre | Media | Alto | Funciones puras con pruebas de tabla; F16–F21; prueba de 12 rondas |
| La revocación de listeners en RTDB no se comporta como se espera | Baja | Bajo | N13 lo documenta; mitigación en el cliente |
| Latencia Chile ↔ `us-central1` y arranques en frío | Media | Medio | Indicadores de "cantando…"; ventanas de 5 s holgadas; evaluar `minInstances` solo si molesta |
| Abuso al desplegar (bots, fuerza bruta) | Media | Medio-alto (costo) | §11.4; App Check; interruptor de emergencia |
| Gasto inesperado (Artifact Registry, logs) | Baja | Bajo-medio | Política de limpieza de imágenes; nivel de logs; alertas |
| Pérdida de identidad anónima | Media | Bajo | Aviso en la interfaz; `removeMember`; identidad recuperable futura |
| Que las 3 copias del núcleo compartido diverjan | Baja | Medio | Control de hash en CI |
| Que reaparezcan mecánicas de apuesta | Baja | Alto (tienda, legal) | `grep` en CI; principio en `SEGURIDAD.md` |
| Inestabilidad de pruebas E2E por tiempos | Media | Bajo | Reloj inyectado; modo prueba; reintentos limitados en CI |
| Cambios de precios o cuotas de Google | Media | Variable | Verificación antes del despliegue (§11) |

### 13.2 Reversión

| Situación | Reversión |
|---|---|
| Durante 1A–1F (todo local) | Revertir o cerrar el PR de la entrega. Producción no se toca |
| Despliegue futuro: fallan las reglas | Volver a `.read: false, .write: false` (estado seguro actual). **Nunca reabrir la base** |
| Despliegue futuro: fallan las funciones | Redesplegar la versión etiquetada anterior, o activar `config/maintenance` |
| Despliegue futuro: falla el cliente | `firebase hosting:rollback` (o "Revertir" en la consola) |
| Despliegue futuro: App Check bloquea a usuarios legítimos | Quitar la aplicación en la consola (inmediato) |
| Datos heredados de `rooms/` | **No se borran** sin su autorización (C11). Con el modelo nuevo conviven sin conflicto: las rutas nuevas usan `roomId`, las salas heredadas usan códigos de 4 letras y no tienen `meta.state`, por lo que las reglas nuevas las dejan inaccesibles |

**Criterio para revertir un despliegue:** más del 10 % de errores de funciones o de `PERMISSION_DENIED` en 30 minutos, o imposibilidad de completar una ronda de punta a punta.

---

## 14. Criterios de aceptación de la Etapa 1

1. **Experiencia:** una familia (≥4 dispositivos, celular y computador) juega **10 rondas seguidas en la misma sala**: crear → invitar → repartir → jugar → ganadores y porotos → Nueva ronda (un toque) → continuar.
2. Prueba de 12 rondas, E2E de 10 rondas y prueba manual de 10 rondas en verde, con desconexiones, recargas, dos pestañas, traspaso de anfitrión y reclamos simultáneos.
3. 100 % en verde de las pruebas unitarias, de reglas (R1–R6, N1–N15) y de funciones (F1–F27), ejecutándose en CI.
4. **Cero** bolas repetidas, rondas duplicadas, premios duplicados, cartones cambiados después de mostrarse o premios fuera de ventana, en todas las pruebas.
5. `sameBall`: todos los reclamos válidos de una misma ventana ganan, incluido el último premio, y ningún reclamo es aceptado después de su ventana o de `finished`.
6. Invariante de puntaje verificada; los porotos se conservan entre rondas y tras reconectar.
7. Los clientes solo escriben su presencia. No pueden leer cartones ajenos, cartones de rondas anteriores, semillas ni listados de salas.
8. Listeners constantes a lo largo de 10 rondas; cada efecto ocurre una vez por evento observado en vivo; sin celebraciones repetidas al recargar.
9. Reconexión tras una recarga en menos de 5 s (red local o emulador) con el mismo jugador, cartón y fase.
10. Búsqueda de términos prohibidos vacía; `HOST_PASSWORD` y la clave antigua del anfitrión (omitida en este documento) ausentes.
11. Las 3 copias del núcleo compartido son idénticas; tipos verificados; lint sin errores.
12. Producción **sin cambios**: reglas en `false/false`, sin Blaze, sin despliegues ni datos borrados.
13. `docs/DESPLIEGUE.md` y `docs/COSTOS.md` completos, con límites, alertas, interruptor de emergencia y reversión, listos para su revisión.
14. La interfaz funciona a 360 px y a 1280 px de ancho. El rediseño visual queda para la Etapa 2.

---

## 15. Decisiones que aún requieren su autorización

| # | Decisión | Recomendación |
|---|---|---|
| A1 | Comenzar la implementación por la **entrega 1A** (una rama y un PR) | Sí, cuando usted lo autorice |
| A2 | Confirmar el alojamiento actual (GitHub Pages u otro) con las comprobaciones de §4.5 | Necesario antes de 1A |
| A3 | Mover los archivos web a `public/` | Sí (estructura estándar de Hosting) |
| A4 | Functions en JavaScript con `@ts-check` en lugar de TypeScript compilado | Sí (menor costo y núcleo compartido sin compilación) |
| A5 | Ventanas: 5 s de reclamación y 15 s tras la bola 75 | Sí |
| A6 | Limpieza oportunista en lugar de una función programada | Sí (sin Cloud Scheduler) |
| A7 | Incluir `removeMember` (anfitrión) para fantasmas | Sí |
| A8 | Código de recuperación de puesto por sala (§9.8) | Posponer a la identidad recuperable |
| A9 | Repositorio público o privado (afecta los minutos de CI y la exposición del historial) | Decisión suya |
| A10 | **Despliegue en producción** (Blaze, App Check, Hosting, reglas nuevas) | Autorización aparte al terminar 1F |
| A11 | **Borrado de las salas antiguas** de `rooms/` | Autorización aparte; no es necesario para operar |

**Quedo a la espera de su autorización explícita.** No se ha implementado nada: no se modificó el repositorio, no se instalaron dependencias, no se activó Blaze, no se desplegó nada y no se cambió Firebase.
