# Observaciones pendientes para entregas posteriores

**Origen:** revisión del responsable del proyecto sobre la entrega 1A y el anexo técnico v3.1 (21-11-2026).
**Prevalencia:** especificación v3 < anexo v3.1 < este documento. Donde haya contradicción, prevalece este documento.
**Estado:** registradas. Las propuestas se confirman al implementar cada entrega, con sus pruebas.

| # | Tema | Entrega | Estado |
|---|---|---|---|
| O1 | Coherencia entre los 90 s de ausencia del anfitrión y la validez de la presencia | 1B (reglas) + 1E | **Aprobado.** Reglas de ranuras implementadas en 1B (`at ≤ now`, `s0…s4`); latido y vencimiento pendientes para 1E |
| O2 | Atomicidad de `removeMember` | 1C | **Aprobado.** `live.roster` ya es la fuente de membresía en las reglas (1B); las funciones atómicas llegan en 1C |
| O3 | Jugador que completó antes y reclama dentro de la ventana | 1D | **Aprobado** por el responsable |
| O4 | Dos ejecuciones concurrentes que retoman la misma solicitud vencida de `createRoom` | 1C | Propuesta abajo |
| O5 | Límite de la reparación oportunista del historial | 1D (documentar) / antes de XP | Documentado; resolución antes de XP y rankings |
| O6 | Pruebas con teléfonos sin exponer los emuladores a Internet | 1F | Propuesta abajo |

---

## O1. Presencia: latido, vencimiento y recuperación

**Problema:** el anexo X2 consideraba "en línea" una ranura con `at` de hasta 10 min de antigüedad, mientras que el traspaso de anfitrión ocurre a los 90 s. Con esos valores, un anfitrión que se desconectó sin `onDisconnect` (corte de energía, red perdida) seguiría pareciendo "en línea" 10 minutos y el traspaso no ocurriría a tiempo.

**Propuesta:**
| Parámetro | Valor | Motivo |
|---|---|---|
| Latido (*heartbeat*) | Cada pestaña con ranura actualiza `slots/sN/at` cada **30 s** mientras la app está abierta | Mantiene viva la presencia aunque falle `onDisconnect` |
| Vencimiento de una ranura | `at` con más de **75 s** (2,5 latidos) se considera vencida | Tolera un latido perdido sin falsos negativos |
| Anfitrión ausente | Sin ranuras vigentes durante **90 s** seguidos → `ensureHost` | 90 s > 75 s: coherente |
| Desconexión limpia | `onDisconnect().remove()` borra la ranura al instante | El reloj de 90 s empieza antes |
| Ranuras muertas | La limpieza oportunista borra las de más de 24 h | Evita basura acumulada |
| Recuperación | Al volver, la pestaña toma una ranura y escribe `at` de inmediato. Si ya hubo traspaso, sigue como jugador (X3) | Sin pérdida de porotos |

**Consideraciones:**
- **Celulares en segundo plano:** al bloquear la pantalla, el navegador puede pausar los temporizadores y el latido se detiene. Un anfitrión con el teléfono bloqueado más de 90 s perderá el rol. Es aceptable, porque la partida no puede avanzar sin él, pero la interfaz debe advertirlo: "Si bloqueas la pantalla más de 1 minuto, otro jugador tomará el mando".
- **Costo:** cada latido es una escritura pequeña que reciben los demás miembros. Con 30 jugadores son unas 60 escrituras por minuto en la sala: tráfico muy bajo. Para reducirlo, solo el anfitrión y quienes tengan el rol de "posible anfitrión" (los 3 miembros más antiguos) envían latidos; el resto usa solo `onDisconnect`.
- **El servidor usa su propio reloj:** `ensureHost` compara `at` con `now` del servidor, y las reglas exigen `at ≤ now`, así que un cliente no puede escribir fechas futuras para parecer siempre conectado.

**Pruebas nuevas:** U-O1a (ranura de 74 s vigente, de 76 s vencida); F-O1b (anfitrión sin latido durante 91 s → traspaso; durante 89 s → sin traspaso, con reloj inyectado); E2E-O1c (pestaña del anfitrión en segundo plano con temporizadores pausados → traspaso y recuperación como jugador).

---

## O2. `removeMember` atómico

**Problema:** en X3, `removeMember` verificaba el `epoch` en una transacción sobre `live` y luego cambiaba `members/{uid}.status` en otra escritura. Entre ambas podía ocurrir un traspaso. El "revertir `pendingRemovals`" no es atómico.

**Propuesta: el estado de pertenencia pasa a vivir dentro de `live`.**
- Nuevo nodo `live.roster/{uid}: "active" | "left" | "removed"` (≤30 entradas, unos pocos bytes cada una).
- `members/{uid}` conserva solo el perfil (`name`, `joinedAt`, `role` informativo).
- **Las reglas de lectura** (sala, cartón, presencia) consultan `live/roster/{auth.uid} === 'active'` en lugar de `members/{uid}/status`.
- `removeMember`, `leaveRoom`, `joinRoom` (cupo de 30) y `ensureHost` operan **en una sola transacción sobre `live`**: la verificación del anfitrión (`live.host.uid` y `epoch`), el cambio en `roster` y, por lo tanto, la **revocación efectiva de permisos** ocurren en el mismo instante atómico.
- Se elimina `pendingRemovals`.
- Ventaja adicional: el control de cupo de `joinRoom` (E12 de la v3) y el traspaso de anfitrión dejan de necesitar transacciones sobre `members`.

**Pruebas nuevas:** F-O2a (`removeMember` y `ensureHost` en paralelo, 100 repeticiones: el removido solo queda así si quien lo removió era el anfitrión al confirmar); F-O2b (tras confirmar `removeMember`, la siguiente lectura del removido se deniega); N-O2c (las reglas usan `roster`: un miembro con `members/{uid}` presente pero `roster = "removed"` no puede leer).

---

## O3. Reclamo de un jugador que completó antes (aprobado)

Se confirma la regla normativa del anexo X4: un jugador cuyo patrón quedó completo con una bola anterior (`completionIndex < windowIndex`) **gana si reclama dentro de la ventana válida**. Se registran `completionIndex` y `completionBall` para mostrarlo y auditarlo.

---

## O4. Recuperación concurrente de `createRoom`

**Problema:** en X5, si la solicitud quedaba en `started` por más de 60 s, cualquier reintento la "retomaba". Dos reintentos concurrentes podían retomarla a la vez y ejecutar en paralelo los pasos de creación.

**Propuesta: concesión (*lease*) con dueño único.**
1. El registro `idempotency/{uid}/createRoom/{requestId}` incluye `lease: { owner, until }`.
2. Para continuar, una ejecución genera un `owner` aleatorio y **toma la concesión con una transacción**: solo si no hay concesión o si `until < now`. Fija `until = now + 30 s`.
3. Cada paso de escritura (crear la sala, reservar el código, activar) verifica, **dentro de su propia transacción** o con una transacción previa de renovación, que `lease.owner` siga siendo el suyo. Si no lo es, se detiene sin escribir.
4. Además, los pasos son **idempotentes por construcción**: el `roomId` se fija en el registro la primera vez y no se regenera; la reserva del código es "crear si no existe apuntando a este `roomId`"; la activación es un `set` del mismo valor. Aunque dos ejecuciones avanzaran, convergen en **la misma sala**.
5. La ejecución que pierde la concesión responde `aborted` con `retryAfter`. El cliente reintenta con el mismo `requestId` y recibe la sala terminada.

**Pruebas nuevas:** F-O4a (solicitud vencida + 5 reintentos concurrentes → exactamente 1 sala y 1 código; todos terminan recibiendo el mismo `{roomId, code}`); F-O4b (la ejecución que tiene la concesión se "congela" más de 30 s → otra la toma y termina; la primera, al despertar, no escribe nada).

---

## O5. Límite de la reparación oportunista del historial (documentado)

**Limitación aceptada para la Etapa 1:** sin ejecuciones programadas, si **todos** los clientes se desconectan mientras la ronda está en `closing`, o justo después de `finished` con el historial pendiente, y **no ocurre ninguna interacción posterior** con la sala, la ronda **no se finaliza** o su historial **no se escribe** hasta que alguien vuelva a interactuar. Si nadie vuelve, la sala expira y se borra junto con ese estado.

**Impacto en la Etapa 1:** ninguno práctico. El historial vive dentro de la sala, no hay XP ni rankings permanentes, y los porotos ya quedaron sumados en `scores` al confirmar cada premio.

**Requisito antes de incorporar XP o rankings permanentes** (se elegirá una opción):
| Opción | Cómo | Costo |
|---|---|---|
| A. Tarea diferida por ronda | Al pasar a `closing`, encolar una tarea (Cloud Tasks) que llame a `finalizeRound` en `closesAt` | Requiere Blaze; cuota gratuita mensual de Cloud Tasks; costo bajo |
| B. Barrido programado | Función programada cada N minutos que finaliza rondas vencidas | Requiere Blaze y Cloud Scheduler (pocas tareas gratuitas) |
| C. Cálculo perezoso de XP | La XP se calcula desde `history` al consultarla, y las rondas sin finalizar se resuelven en esa consulta | Sin servicios extra; más complejo |

---

## O6. Pruebas con teléfonos sin exponer los emuladores a Internet

**Principios:** nunca abrir puertos en el router; nunca usar redes Wi-Fi públicas; nunca exponer la interfaz de los emuladores (puerto 4000) fuera del computador; usar siempre el proyecto `demo-bingo-familiar` y datos desechables.

**Propuesta, en orden de preferencia:**

1. **Android por cable USB (sin red):** `adb reverse tcp:5000 tcp:5000`, más los puertos de Auth y Database. El teléfono ve `127.0.0.1:5000` como si fuera local. **No se expone nada en la red.** Es la opción más segura y gratuita (requiere la depuración USB activada).
2. **Red local aislada (Android sin cable o iPhone):**
   - Archivo de configuración separado `firebase.lan.json`, usado **solo** con un script explícito (`npm run emulators:lan`), que liga Hosting, Auth y Database a la **IP privada del computador** (no a `0.0.0.0`) y mantiene la interfaz de los emuladores en `127.0.0.1`.
   - El script **se niega a arrancar** si la IP no es privada (10.x, 172.16-31.x o 192.168.x) y muestra una advertencia con la red detectada.
   - Cortafuegos del sistema operativo: permitir esos puertos **solo desde la subred local**; desactivar la regla al terminar.
   - Preferir la red de invitados del router, o un punto de acceso del propio computador sin salida a Internet.
   - El cliente detecta los emuladores usando `location.hostname`, así que no hay IP fija en el código.
   - Los datos se borran al apagar los emuladores (sin `--export-on-exit`).
3. **iPhone:** opción 2. Alternativa: el Simulador de iOS en una Mac, que usa `127.0.0.1` sin red.

**Pruebas nuevas:** U-O6a (el script LAN rechaza IP públicas y `0.0.0.0`); U-O6b (la configuración LAN no expone el puerto 4000); verificación manual en `docs/PRUEBA-MANUAL-10-RONDAS.md`: comprobar desde otra red (datos móviles) que los puertos **no** responden.
