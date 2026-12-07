# Entregas 1C–1F: estado al 2026-12-07

Rama: `claude/orden-20261206-150-claude-code` → PR hacia `develop/bingo-v2`. Nombre oficial del juego: **Bingo Familiar**.
Nada de esto está desplegado: todo corre en local o en Firebase Emulator Suite con el proyecto `demo-bingo-familiar`.

## Qué quedó hecho

| Entrega | Estado | Contenido |
| --- | --- | --- |
| 1C Salas | **Hecha (servidor)** | `createRoom` con idempotencia por `requestId` (X5) y concesión (O4); `joinRoom` idempotente con cupo de 30 en transacción (E12) y reconexión; `renameMember`, `leaveRoom`, `removeMember` (O2), `ensureHost` (X3, O1); límites de uso por usuario; códigos de 5 caracteres sin colisiones |
| 1D Motor | **Hecha (servidor)** | Transiciones puras en `shared/bingo-engine.js`; cartones deterministas HMAC-SHA256 (§9.3); `newRound` de un toque (§7.4), `resumeDealing`, `callNumber` con `expectedCount`, intervalo mínimo y bloqueo durante ventanas; `claimPrize` con `sameBall`, `completionIndex`/`completionBall` (X4, O3); `endRound` con margen; `finalizeRound` y reparación del historial (X6) |
| 1E Cliente | **Parcial** | Demo local jugable (`public/demo.html`) con el mismo motor, diseño móvil, animaciones y accesibilidad. **Falta** conectar `public/index.html` a las funciones (`api.js`, `room-controller.js`, presencia con ranuras, Web Locks) |
| 1F Pruebas y despliegue | **Parcial** | Resistencia de 12 rondas, concurrencia, integración con Admin SDK y reglas, capturas reales. Documentos de Play Store, privacidad, costos y monetización. **Falta** E2E de 10 rondas contra funciones en el emulador y la prueba manual en teléfonos |

## Cómo probarlo

```bash
npm ci
npm run verify            # lint, tipos, núcleo sincronizado, 103 pruebas unitarias
npm run demo              # http://127.0.0.1:5173/demo.html (sin Firebase)
npm run test:demo         # juega rondas en Chromium; `npm run capturas` regenera docs/capturas/
npm run test:emulators    # reglas (39 pruebas) y humo, en el emulador
npm run test:integracion  # funciones con Admin SDK real contra el emulador de Database
npm run emulators:juego   # Auth + Database + Functions + Hosting locales
```

## Resultados en esta sesión

| Prueba | Resultado |
| --- | --- |
| `npm run verify` | OK: 103 pruebas (motor, funciones con base en memoria, concurrencia, 12 rondas) |
| Reglas (`tests/rules`, 39) | OK contra el emulador de Database iniciado directamente con Java |
| Integración Admin SDK + reglas | OK: ronda completa, doble toque de `newRound`, 10 reclamos simultáneos con un solo pago, cartones ajenos y semillas inaccesibles |
| Demo en Chromium (360 px y 1280 px) | OK: ronda completa, nueva ronda conserva porotos, sin desbordes ni errores de consola |
| Carga de `functions/index.js` con dependencias reales | OK: 13 funciones exportadas; `npm audit --omit=dev`: 0 vulnerabilidades |

Nota del entorno: `firebase emulators:exec` no pudo cargar reglas porque la CLI envía las peticiones locales por el proxy de la sesión. Por eso el emulador de Database se inició directamente; en la CI de GitHub y en un computador normal los scripts `npm run …` funcionan tal cual.

## Garantías verificadas por pruebas

- Cero bolas repetidas y cero premios duplicados con reclamos concurrentes.
- `sameBall`: ganan todos los que reclaman dentro de la ventana, incluido quien completó antes (F32); fuera de la ventana se rechaza (F33). No se canta mientras hay una ventana abierta (F35).
- El anfitrión anterior pierde privilegios tras el traspaso (F28).
- La última ronda queda con historial aunque nadie inicie otra (X6, F43/F44, Soak-X6).
- Invariante de puntaje: los porotos de cada jugador = suma de sus premios en el historial.

## Desviaciones respecto de la especificación

- **Validación sin `zod`:** las entradas se validan con funciones propias (`functions/src/lib/validate.js`) para no sumar dependencias. Misma regla: todo lo que no cumple el formato es `invalid-argument`.
- **Núcleo en dos archivos:** `bingo-core.js` y `bingo-engine.js` (transiciones). `functions/src/lib/transitions.js` de la especificación es `shared/bingo-engine.js`, sincronizado a cliente y servidor y verificado por `check:shared`.
- **Funciones con adaptador de base de datos:** la lógica recibe `deps` (base, reloj, RNG). Así se prueba sin emulador y con reloj inyectado; `index.js` solo las envuelve como callables.

## Actualización 2026-12-07 (orden 20261207-151)

El cliente real (1E), la presencia, la reconexión, la limpieza de salas y la E2E de 10 rondas con varios clientes quedaron hechos en la rama `claude/orden-20261207-151-claude-code`. Detalle, evidencia y limitaciones en [`PRUEBA-FAMILIAR.md`](PRUEBA-FAMILIAR.md). La lista siguiente es la original de esta entrega.

## Pendientes (por prioridad)

1. Cliente real (1E): `public/js/api.js` (callables con reintentos), `room-controller.js` (6 listeners, presencia en ranuras `s0…s4` con latido de 30 s, Web Locks), pantallas a partir del diseño de la demo; quitar del `index.html` antiguo saldo, apuesta, pozo y chat.
2. E2E de 10 rondas contra Functions en el emulador (`tests/e2e/ten-rounds.test.js`) y agregar el emulador de Functions a la CI (requiere cambiar el flujo de pruebas: la orden no permitía crear ni modificar workflows).
3. Limpieza oportunista de salas vencidas (`cleanupRooms`) y de ranuras de presencia viejas.
4. Prueba manual de 10 rondas en teléfonos (O6: `adb reverse`, sin exponer puertos).
5. Despliegue (decisión A10: requiere Blaze, App Check y autorización de Mauricio).
