# Anexo técnico v3.1 — Especificación Etapa 1

**Complementa a:** `especificacion-etapa1-seguridad-v3.md` (no la reemplaza).
**Prevalencia:** donde este anexo contradiga a la v3, **prevalece el anexo**.
**Implementación:** cada corrección se implementa en la entrega indicada, no en 1A.

| # | Corrección | Sección de la v3 afectada | Entrega |
|---|---|---|---|
| X1 | Interruptor de mantenimiento también en los cartones privados | §6.1, §6.2 | 1B |
| X2 | Límite y validación de las conexiones de presencia por usuario | §6.1, §9.5 | 1B (reglas) + 1E (cliente) |
| X3 | Un anfitrión anterior no puede ejecutar acciones privilegiadas tras el traspaso | §4.3, §5, §9.6 | 1C (modelo) + 1D/1E (funciones) |
| X4 | Definición correcta de `sameBall` y registro de la bola de completado | §8.2, §5 | 1D |
| X5 | Clave de idempotencia en `createRoom` | §4.3, §9.4 | 1C |
| X6 | La última ronda terminada queda registrada aunque no se inicie otra | §7.3, §7.4, §9.4 | 1D |

---

## X1. Mantenimiento también en los cartones privados

**Problema en la v3:** `config/maintenance = true` cortaba la lectura de `rooms/` y la presencia, pero la regla de `roomPrivate/…/cards` no lo consultaba. Durante el mantenimiento los cartones seguían siendo legibles.

**Regla corregida:**
```json
"roomPrivate": {
  "$roomId": {
    "cards": {
      "$roundKey": {
        "$uid": {
          ".read": "auth != null && auth.uid === $uid && root.child('config/maintenance').val() !== true && root.child('rooms').child($roomId).child('meta/state').val() === 'active' && root.child('rooms').child($roomId).child('members').child($uid).child('status').val() === 'active' && root.child('rooms').child($roomId).child('live/roundKey').val() === $roundKey"
        }
      }
    }
  }
}
```

Se agrega también la condición `meta/state === 'active'`, coherente con la lectura de la sala. Las lecturas de `userRooms/{uid}/current` siguen permitidas en mantenimiento: solo indican a qué sala volver y no exponen datos de juego.

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| N16 | `maintenance = true` → leer el propio cartón actual | Denegado |
| N17 | `maintenance = true` → un listener del cartón ya abierto | Recibe `permission_denied` (o se documenta el comportamiento real del emulador, como en N13) |
| R7 | `maintenance = false` (o ausente) → leer el propio cartón actual | Permitido (regresión) |
| N18 | Sala con `meta/state = 'pending'` → leer el propio cartón | Denegado |

---

## X2. Límite de conexiones de presencia

**Problema en la v3:** la clave `connections/{connId}` era libre, con largo entre 10 y 32 caracteres. Las reglas de RTDB **no pueden contar hijos**, así que un cliente malicioso podía crear miles de conexiones falsas: el nodo crecía y se enviaba a todos los miembros.

**Diseño corregido: ranuras fijas.**
- Cada usuario tiene como máximo **5 ranuras**: `presence/{uid}/slots/{s0…s4}`. El máximo de conexiones queda impuesto por las reglas, porque cualquier otra clave se rechaza.
- **Asignación en el cliente** (`room-controller.js`): cada pestaña intenta tomar `navigator.locks.request("bf:slot:{roomId}:s{n}", {ifAvailable: true})` para n = 0…4 y se queda con la primera libre. El lock es exclusivo entre las pestañas del mismo navegador, y todas las conexiones de un `uid` anónimo viven en ese navegador (la identidad no se comparte entre dispositivos). Así **dos pestañas nunca comparten ranura** y el `onDisconnect().remove()` de una no borra la de otra.
- **Sin Web Locks** (navegadores antiguos): se usa la ranura `s0` con identificador de pestaña. Si otra pestaña la pisa, la presencia se reescribe al recibir `.info/connected`. Es un caso degradado aceptable y queda documentado.
- **Sin ranura libre** (6.ª pestaña): esa pestaña funciona solo en lectura de presencia y muestra el aviso "Tienes demasiadas pestañas abiertas".

**Regla corregida (reemplaza a `presence` de la v3 §6.1):**
```json
"presence": {
  "$uid": {
    ".write": "auth != null && auth.uid === $uid && root.child('config/maintenance').val() !== true && root.child('rooms').child($roomId).child('meta/state').val() === 'active' && root.child('rooms').child($roomId).child('members').child($uid).child('status').val() === 'active'",
    "slots": {
      "$slot": {
        ".validate": "$slot.matches(/^s[0-4]$/) && newData.hasChildren(['at', 'tab']) && newData.child('at').isNumber() && newData.child('at').val() <= now && newData.child('tab').isString() && newData.child('tab').val().matches(/^[A-Za-z0-9_-]{8,24}$/)",
        "at": { ".validate": true },
        "tab": { ".validate": true },
        "$other": { ".validate": false }
      }
    },
    "lastSeen": { ".validate": "newData.isNumber() && newData.val() <= now" },
    "$other": { ".validate": false }
  }
}
```

**Lado servidor:** "en línea" = existe al menos una ranura con `at` posterior a `now - 10 min`. `ensureHost` ignora las ranuras más antiguas, que quedan como restos de cortes sin `onDisconnect`. La limpieza oportunista borra ranuras de más de 24 h.

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| N19 | Escribir `slots/s5`, `slots/abc`, `slots/s10` | Denegado |
| N20 | Ranura sin `tab`, con `tab` de 3 caracteres o con caracteres inválidos | Denegado |
| N21 | Escribir `presence/{uid}/connections/...` (la ruta antigua de la v3) | Denegado |
| N22 | Ranura con `at` en el futuro o con campos extra | Denegado |
| R8 | Escribir y borrar `slots/s0`…`slots/s4` propias | Permitido |
| E2E-X2a | 2 pestañas del mismo jugador → ranuras distintas; al cerrar una, la otra sigue en línea | OK |
| E2E-X2b | 6 pestañas → la 6.ª muestra el aviso y no escribe presencia | OK |
| U-X2 | `ensureHost` con una única ranura de hace 11 min → el anfitrión se considera ausente | OK |

---

## X3. El anfitrión anterior pierde sus privilegios de inmediato tras el traspaso

**Problema en la v3:** las funciones privilegiadas verificaban `meta.hostUid` **antes** de la transacción sobre `live`. Entre esa lectura y la confirmación podía ocurrir un traspaso (`ensureHost`), y el anfitrión anterior terminaba ejecutando una acción privilegiada (condición de carrera de verificación y uso).

**Diseño corregido:**
- La autoridad vive **dentro de `live`**: `live.host = { uid, epoch }`. `meta.hostUid` queda solo como espejo informativo.
- Toda acción privilegiada (`updateSettings`, `newRound`, `resumeDealing` si la llama el anfitrión, `callNumber`, `endRound`, `removeMember`) verifica `live.host.uid === auth.uid` **dentro del callback de la transacción sobre `live`**. Como RTDB serializa las transacciones del nodo, la verificación y la acción son atómicas.
- `ensureHost` y `leaveRoom` (cuando sale el anfitrión) cambian `live.host` en una transacción sobre `live`, incrementan `epoch` y después actualizan `members/{uid}.role` y el espejo `meta.hostUid`. Esas dos escrituras son informativas: el poder depende solo de `live.host`.
- **`removeMember`** (que escribe en `members`, fuera de `live`): primero confirma una transacción sobre `live` que verifica `live.host` y registra `live.pendingRemovals[uid] = epoch`; luego escribe `members/{uid}.status = "removed"` solo si el `epoch` sigue igual. Si cambió, revierte `pendingRemovals` y responde `permission-denied`. El punto que decide si la acción vale es la transacción sobre `live`.
- **Cliente:** el auto-cantado y los controles de anfitrión se detienen cuando cambia `live.host.uid` o `live.host.epoch`. El cliente envía `hostEpoch` en sus llamadas privilegiadas; si no coincide, el servidor responde `permission-denied` con `reason: "host-changed"` y la interfaz pasa a modo jugador.

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| F28 | Traspaso confirmado → el anterior anfitrión llama `callNumber`, `newRound`, `endRound`, `updateSettings` o `removeMember` | `permission-denied` (`host-changed`) en todas |
| F29 | `ensureHost` y `callNumber` del anfitrión saliente **en paralelo** (100 repeticiones con tiempos aleatorios) | En cada caso, o la bola se canta **antes** del traspaso (orden de confirmación) o se rechaza; **nunca** una bola confirmada después de que `live.host` cambió |
| F30 | `removeMember` concurrente con un traspaso | El miembro no queda removido por un anfitrión que ya no lo era |
| F31 | El anfitrión saliente vuelve a conectarse | Sigue como jugador; sus porotos se conservan; `epoch` no cambia por su regreso |
| E2E-X3 | El anfitrión pierde la conexión más de 90 s con el auto-cantado activo y luego vuelve | Su pestaña deja de cantar; aparece "Ahora eres jugador" |

---

## X4. Definición correcta de `sameBall` y bola de completado

**Problema en la v3:** se confundían dos conceptos distintos:
- **Bola de completado** de un jugador: la bola con la que *su* patrón quedó completo.
- **Bola de la ventana**: la última bola cantada cuando se abrió la ventana de reclamación.

Tampoco se registraba la bola de completado, que hace falta para auditar, mostrar ("completó con N42") y calcular la XP en el futuro.

**Definiciones normativas:**
- `called` es la secuencia ordenada de bolas; `called[k-1]` es la k-ésima bola cantada.
- **Bola de completado** de un jugador X para un patrón P: `completionIndex(X, P) = min { k : P ⊆ marcadas(cartón_X, called[0..k-1]) }`. Se guarda junto con la bola (`completionBall = called[k-1]`). Siempre la calcula el servidor.
- **Bola de la ventana** del premio P: `windowIndex(P) = calledCount` al momento en que el primer reclamo válido abre la ventana. Mientras la ventana está abierta, `calledCount` no cambia (`callNumber` queda bloqueado), así que todos los reclamos de la ventana ven exactamente las mismas bolas.
- **Política `sameBall` (normativa):** gana el premio P todo jugador que lo reclame **antes de `windowClosesAt`** y cuyo patrón esté completo con las bolas cantadas hasta la bola de la ventana, es decir, con `completionIndex(X, P) ≤ windowIndex(P)`.
- **Reclamo tardío (jugador "dormido"):** si X completó con una bola anterior (`completionIndex < windowIndex`) y no reclamó a tiempo, **igual gana si reclama dentro de la ventana**. Fuera de la ventana, el premio ya está cerrado. Es la regla del salón: "vale mientras no se cante otra bola después del ¡bingo!".
- **Qué se registra por ganador:** `winners[uid] = { points, completionIndex, completionBall, claimedAt }`. Para el premio: `windowIndex` y `windowBall = called[windowIndex-1]`.
- La interfaz muestra "Ganó con la bola N42". Si `completionIndex < windowIndex`, agrega "(completó con G51)" de forma informativa.

**Nuevo modelo de premio (reemplaza a §5 de la v3 en `live.round.prizes`):**
```
prizes/{type}: { status: "open"|"window"|"closed",
                 windowIndex, windowBall, windowClosesAt,
                 winners: { uid: { points, completionIndex, completionBall, claimedAt } } }
```

**Función pura** (en `bingo-core.js`, entrega 1D): `completionIndex(card, patternCells, calledOrder) → number | null`. Devuelve `null` si el patrón no está completo.

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| U-X4a | `completionIndex` con un patrón completado en la bola 12, con bolas que no le sirven después | 12 |
| U-X4b | Patrón incompleto | `null` |
| U-X4c | Patrón que incluye solo la casilla libre y celdas completadas desde el comienzo | El índice de la última celda necesaria |
| F32 | A completa en la bola 10 sin reclamar; B completa en la 12 y reclama; A reclama 2 s después | Ganan ambos; A con `completionIndex = 10` y B con 12; `windowIndex = 12` |
| F33 | Igual que F32, pero A reclama a los 6 s | Solo gana B |
| F34 | Dos jugadores que completan con la misma bola y reclaman a la vez | Ambos con igual `completionIndex = windowIndex` |
| F35 | Ventanas de Figura 1 y Figura 2 abiertas con la misma bola | Ambas con el mismo `windowIndex`; `callNumber` sigue bloqueado hasta que cierren las dos |
| F36 | El historial contiene `completionIndex` y `completionBall` de cada ganador | OK |

---

## X5. Clave de idempotencia en `createRoom`

**Problema en la v3:** si la respuesta de `createRoom` se perdía (red móvil) y el cliente reintentaba, se creaba una **segunda sala**. Además se gastaba el límite de creación.

**Diseño:**
- El cliente genera `requestId` (UUID v4 con `crypto.randomUUID()`) al pulsar "Crear sala" y lo guarda en `sessionStorage["bf:createRoom:pending"]` hasta recibir una respuesta definitiva. Todos los reintentos usan el mismo `requestId`.
- El servidor valida el formato (UUID v4) y usa `idempotency/{uid}/createRoom/{requestId}`, escrito solo por Functions y sin lectura para los clientes:
  1. Transacción para crearlo si no existe: `{ state: "started", startedAt }`. Si ya existe:
     - con `state: "done"`, responde **la misma** `{roomId, code}` sin crear nada;
     - con `state: "started"` hace menos de 60 s, responde `aborted` con `retryAfter` (hay otra ejecución en curso);
     - con `state: "started"` hace más de 60 s, retoma: si guardó `roomId`, continúa la creación de esa sala.
  2. Crea la sala (§9.4 de la v3) y guarda `roomId` en el registro apenas lo genera.
  3. Al terminar: `{ state: "done", roomId, code, doneAt }`.
- **El límite de uso se cuenta una sola vez por `requestId`** (al pasar de inexistente a `started`).
- **Vencimiento:** 24 h; la limpieza oportunista borra los registros vencidos.
- **Reglas:** `idempotency/` sin reglas, es decir, denegado. Se agrega a la prueba N12.
- El mismo mecanismo queda disponible para futuras operaciones no idempotentes por naturaleza (por ejemplo, compras cosméticas).

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| F37 | `createRoom` ×2 en paralelo con el mismo `requestId` | 1 sala; ambas respuestas iguales o una `aborted` seguida de un reintento con la misma sala |
| F38 | Respuesta perdida (simulada) + reintento con el mismo `requestId` | La misma sala; el límite se cuenta 1 vez |
| F39 | Falla inyectada tras guardar `roomId` + reintento pasados 60 s | Retoma la misma sala; sin salas huérfanas |
| F40 | `requestId` con formato inválido o ausente | `invalid-argument` |
| F41 | Mismo `requestId` desde **otro `uid`** | Se trata como independiente (la clave incluye `uid`): no hay fuga de la sala de otro usuario |
| N23 | El cliente lee o escribe `idempotency/` | Denegado |

---

## X6. La última ronda terminada queda registrada siempre

**Problema en la v3:** el historial de la ronda N se escribía tras `finalizeRound` y se "reparaba" en el paso 1 de `newRound`. Si la función fallaba entre la confirmación de `finished` y la escritura del historial, y **nadie iniciaba otra ronda** (la familia se iba), la última ronda quedaba sin historial. Además, si todos se desconectaban durante `closing`, la ronda nunca se finalizaba.

**Diseño:**
1. **Marca dentro de `live`:** al confirmar `finished`, la misma transacción fija `live.round.historyState = "pending"`.
2. **Escritura del historial:** inmediatamente después, `set` idempotente de `history/{roundKey}` desde el snapshot confirmado (contenido idéntico en cada intento). Luego una transacción sobre `live` fija `historyState = "written"` solo si `roundKey` coincide.
3. **Reparación (sin funciones programadas), desde cuatro vías:**
   - **Clientes:** cualquier miembro que vea `phase === "finished"` con `historyState === "pending"` por más de 5 s llama a `finalizeRound({roomId, roundKey})`, con 0–2 s al azar. En una ronda ya terminada, esa llamada solo **repara el historial** (idempotente).
   - **Funciones:** toda función que toque la sala (`joinRoom`, `newRound`, `leaveRoom`, `ensureHost`) repara primero el historial pendiente.
   - **Rondas `closing` vencidas sin finalizar:** las mismas vías las finalizan primero (si `now ≥ closesAt`) y luego escriben el historial.
   - **Limpieza oportunista:** antes de borrar una sala expirada, finaliza la ronda `closing` vencida y escribe el historial pendiente. Esto aplica solo si el historial debe conservarse fuera de la sala; en la Etapa 1 el historial vive dentro de la sala y se borra con ella, así que este punto queda preparado para la XP futura (`xpEvents`), sin costo adicional ahora.
4. **Garantía declarada:** toda ronda que llegue a `finished` tiene su `history/{roundKey}` escrito **antes de la siguiente interacción con la sala**, o **dentro de unos 7 s** si hay algún miembro conectado. Si todos los dispositivos se apagan exactamente en ese intervalo, el historial se escribe en la próxima interacción o, como muy tarde, antes de que la limpieza borre la sala. Un `newRound` **nunca** avanza mientras `historyState !== "written"`: primero lo repara.

**Pruebas:**
| # | Caso | Esperado |
|---|---|---|
| F42 | Falla inyectada entre `finished` y la escritura del historial; un cliente ve `pending` y llama `finalizeRound` | Historial escrito una vez; `historyState = "written"` |
| F43 | Igual que F42, pero sin clientes conectados; 1 h después alguien llama `joinRoom` | `joinRoom` repara el historial antes de responder |
| F44 | `closing` vencido y todos desconectados; luego `joinRoom` | Se finaliza la ronda y se escribe el historial |
| F45 | `newRound` con `historyState = "pending"` | Primero escribe el historial; después avanza. El historial de N no se pierde |
| F46 | 5 llamadas de reparación en paralelo | Un solo contenido de historial (idéntico); `historyState` termina en `"written"` |
| Soak-X6 | En la prueba de 12 rondas: la **última ronda (12) termina sin `newRound` posterior** | `history/r0012` existe y está completo |

---

## Resumen de pruebas nuevas

- **Reglas:** R7, R8, N16–N23.
- **Funciones:** F28–F46.
- **Unitarias:** U-X2, U-X4a–c.
- **E2E:** E2E-X2a, E2E-X2b, E2E-X3.
- **Resistencia:** Soak-X6, y además la ronda 6 de la prueba de 12 rondas se extiende para verificar `completionIndex`.

Todas se ejecutan en Firebase Emulator Suite, **sin Blaze y sin costo**.

## Ajustes al modelo de datos (resumen)

```
rooms/{roomId}/live/host            { uid, epoch }                         ← autoridad (X3)
rooms/{roomId}/live/pendingRemovals { uid: epoch }                         ← X3
rooms/{roomId}/live/round/historyState  "pending" | "written"              ← X6
rooms/{roomId}/live/round/prizes/{type} + windowIndex, windowBall,
                                         winners/{uid}: {points, completionIndex, completionBall, claimedAt}  ← X4
rooms/{roomId}/presence/{uid}/slots/{s0..s4} { at, tab }                   ← X2 (reemplaza connections/)
idempotency/{uid}/createRoom/{requestId} { state, roomId, code, startedAt, doneAt }   ← X5 (denegado a clientes)
```
