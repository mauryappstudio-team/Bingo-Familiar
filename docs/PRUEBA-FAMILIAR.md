# Prueba familiar multijugador — sin costo

Rama: `claude/orden-20261207-151-claude-code` → PR hacia `develop/bingo-v2`.
**Dependencia:** esta rama parte del commit `d44c84e` del PR #2 (`claude/orden-20261206-150-claude-code`), que todavía no está fusionado. Si el PR #2 se fusiona primero, este PR solo mostrará los cambios nuevos; si se fusiona este antes, incluye también los de #2.

Todo corre en **un computador de la casa** con Firebase Emulator Suite (proyecto `demo-bingo-familiar`). No se usa Firebase de producción, ni el plan Blaze, ni ningún servicio pagado, y nada queda expuesto a internet. Juego recreativo: los porotos no tienen valor.

> **Estado honesto:** el juego multijugador real (funciones + base de datos + varios navegadores) está **probado de punta a punta en el emulador**, con teléfonos **simulados** en Chromium. La prueba con **teléfonos físicos** en la Wi-Fi de la casa **no se pudo hacer** en este entorno y queda pendiente (sección 6). No está listo para publicar.

---

## 1. Qué hay que instalar en el computador (gratis)

| Programa | Versión | Verificar |
| --- | --- | --- |
| Node.js | 22.13 o superior | `node -v` |
| Java JDK (Temurin) | 21 | `java -version` |
| Git | reciente | `git --version` |

## 2. Preparar (una sola vez)

```bash
git clone https://github.com/mauryappstudio-team/Bingo-Familiar.git
cd Bingo-Familiar
git checkout claude/orden-20261207-151-claude-code
npm ci
npm ci --prefix functions
```

La primera vez, `firebase-tools` descarga los emuladores (gratis, unos 100 MB).

## 3. Jugar solo en el computador (para probar)

```bash
npm run juego
```

Abre `http://127.0.0.1:5173/` en dos o más ventanas **de incógnito o de navegadores distintos** (cada una es un jugador distinto). Uno toca **Crear sala** y los demás escriben el código de 5 letras.

## 4. Jugar con varios teléfonos en la misma Wi-Fi

1. Conecta el computador y los teléfonos **a la misma red Wi-Fi de la casa** (no una Wi-Fi pública).
2. En el computador:
   ```bash
   npm run juego:lan
   ```
   Si el computador tiene varias redes, indica la IP de la Wi-Fi: `node scripts/juego-local.mjs --lan --ip 192.168.1.20`
   (en Windows: `ipconfig` → "Dirección IPv4" del adaptador Wi-Fi).
3. La consola muestra una dirección como `http://192.168.1.20:5173/`. Ábrela en **Chrome de cada teléfono Android** (o Safari en iPhone).
4. Opcional: menú ⋮ → **Agregar a la pantalla principal** para abrirla como app.
5. El anfitrión toca **Crear sala** y lee el código en voz alta; los demás tocan **Unirme**. Se puede compartir el enlace `http://192.168.1.20:5173/?sala=ABCDE` para que el código venga escrito.
6. Para terminar: `Ctrl+C` en el computador. Los datos de prueba se borran al apagar (viven en memoria del emulador).

**Windows:** la primera vez el firewall pregunta por Node.js y Java: permite **solo "Redes privadas"** y verifica que la Wi-Fi de la casa esté marcada como red privada. No permitas "Redes públicas".

### Alternativa por cable USB (sin usar la Wi-Fi)

Con la depuración USB activada en el Android y `adb` (Android Platform Tools, gratis):

```bash
npm run juego
adb reverse tcp:5173 tcp:5173
adb reverse tcp:9099 tcp:9099
adb reverse tcp:9000 tcp:9000
adb reverse tcp:5001 tcp:5001
```

En el teléfono abre `http://127.0.0.1:5173/`. Así nada escucha en la red de la casa.

## 5. Comandos útiles

| Comando | Para qué |
| --- | --- |
| `npm run juego` | Servidor de prueba solo en este computador |
| `npm run juego:lan` | Servidor de prueba para teléfonos en la misma Wi-Fi |
| `npm run test:multijugador` | E2E: 10 rondas con 4 navegadores independientes (≈ 4 min) |
| `npm run limpiar:salas` | Borra salas de prueba vencidas del emulador (`-- --todas` borra todas) |
| `npm run verify` | Lint, tipos y 117 pruebas unitarias |

## 6. Evidencia de esta entrega (2026-12-07)

| Prueba | Resultado |
| --- | --- |
| `npm run verify` | OK: lint, tipos, núcleo y SDK verificados; **117 pruebas** (14 nuevas: API, presencia, limpieza) |
| `npm run test:multijugador` | **OK** (243 s): 4 clientes independientes (Pixel 7, Galaxy S9+, iPhone 13 y escritorio emulados), **10 rondas** de 60 bolas, **16 premios** otorgados (una ronda con 3 ganadores de la misma bola), puntajes del servidor = suma del historial = lo que muestra cada pantalla |
| Reconexión (ronda 3) | OK: al recargar a mitad de ronda vuelve la misma identidad, la misma sala y **el mismo cartón** |
| Corte de red (ronda 6) | OK: un cliente sin conexión 4 s se pone al día al volver |
| Salida (ronda 8) | OK: el jugador queda `left` y desaparece de la lista de los demás |
| Reclamos | OK: en cada ronda se comprobó contra el servidor que ningún premio alcanzable quedó sin reclamar desde la interfaz |
| Contexto no seguro | OK: 2 de los 4 clientes sin Web Locks ni `crypto.randomUUID` (como Android por `http://192.168.x.x`) |
| Red | OK: ninguna solicitud salió de `127.0.0.1` (sin producción ni CDN) |
| Limpieza | OK: la sala de prueba se borra al final (sala, cartones, semillas, código, punteros) |
| Integración Admin SDK | OK: 2 pruebas, incluida la limpieza con consulta indexada real (`orderByChild('expiresAt')`) |
| `npm run test:demo` | OK (sin regresiones) |

**Ritmo de prueba:** la E2E usa `--rapido` (bolas cada 0,3 s y cierre manual de 1 s). Solo se activa en el emulador (`FUNCTIONS_EMULATOR=true` y `BINGO_RITMO_PRUEBA=1`); en un despliegue real esa rama no existe. Con `npm run juego` se usan los tiempos normales (2 s entre bolas, ventana de 5 s).

## 7. Seguridad de la prueba en red local

- Los emuladores escuchan **solo en la IP privada elegida** (10/8, 172.16/12, 192.168/16). El script rechaza IP públicas y `0.0.0.0`. No se abren puertos en el router: **nada queda accesible desde internet**.
- El cliente acepta solo bucle local o IP privada, y exige que todas las direcciones (Auth, Database, Functions) apunten **al mismo equipo** que sirvió la página. Dominios, IP públicas y servicios de Google siguen bloqueados (pruebas unitarias).
- La interfaz web de los emuladores queda **desactivada** en este modo.
- **Advertencia:** cualquiera conectado a la misma Wi-Fi podría usar las credenciales fijas de administración del emulador y leer o borrar los datos de prueba. Por eso: usar solo la Wi-Fi de la casa, solo nombres de pila o apodos, y apagar con `Ctrl+C` al terminar. No hay datos reales ni dinero involucrado.
- Los nombres de los jugadores se muestran siempre como texto (sin HTML).
- Las reglas de seguridad (`database.rules.json`) no cambiaron; el script las carga en el emulador al arrancar.

## 8. Hallazgos y cambios técnicos

- **Espacio de nombres de la base (corregido):** las funciones en el emulador escriben en `?ns=demo-bingo-familiar`, pero el cliente leía `demo-bingo-familiar-default-rtdb`, así que el cliente nunca habría visto las salas. El cliente ahora usa `demo-bingo-familiar`, y `scripts/juego-local.mjs` carga las reglas en ese espacio. La prueba de humo antigua (`tests/emulator/smoke.test.js`) sigue usando `-default-rtdb`; conviene revisarla cuando se toque el flujo de CI.
- **Cliente real (1E):** `public/jugar.html` + `js/jugar.js`, `js/api.js` (callables con reintentos solo para errores transitorios y mismo `requestId`), `js/room-controller.js` (6 listeners, mantenimiento automático: finalizar ronda vencida, reanudar reparto trabado, traspaso de anfitrión ausente) y `js/presence.js` (ranuras `s0…s4`, latido de 30 s, Web Locks cuando existen, limpieza de ranuras vencidas propias).
- **Limpieza de salas:** `functions/src/cleanup.js` borra salas vencidas al crear una sala (máximo 10 por vez, sin tareas programadas ni Blaze). `scripts/limpiar-salas-prueba.mjs` limpia el emulador a mano.
- `public/index.html` (versión antigua con saldo, apuesta, pozo y chat) **no se modificó**: la app nueva está en `jugar.html`. Reemplazarla queda para una entrega siguiente, junto con sus pruebas E2E.

## 9. Limitaciones y pendientes

1. **Sin prueba en teléfonos físicos.** Este entorno no tiene una IP de red privada ni teléfonos; el modo `--lan` está implementado y validado por pruebas unitarias, pero no se ejecutó con teléfonos reales. Es el siguiente paso, con las instrucciones de la sección 4.
2. **Sin APK.** El SDK de Android no está instalado y la red de este entorno bloquea su descarga (`dl.google.com`: 403). Se entrega el acceso web local, que funciona en Android e iPhone sin instalar nada. Un APK además necesitaría el mismo servidor del computador.
3. **Traspaso de anfitrión** por ausencia (90 s) cubierto por pruebas unitarias e implementado en el cliente, pero no ejecutado en la E2E (alargaría la prueba más de 2 minutos).
4. **CI:** la E2E multijugador no corre en GitHub Actions; agregarla exige modificar el flujo de pruebas, que esta orden no permite.
5. **Sin despliegue:** producción sigue sujeta a la decisión A10 (Blaze, App Check y autorización de Mauricio).
