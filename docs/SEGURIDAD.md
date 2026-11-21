# Seguridad — Bingo Familiar Chile

**Estado:** Etapa 1B (autenticación anónima, reglas de Realtime Database y aislamiento de producción).
**Principio rector:** el servidor es la autoridad. Los clientes leen el estado y solo escriben su presencia.
**Juego exclusivamente recreativo:** porotos virtuales sin valor monetario. Sin apuestas, pozos, recargas, premios canjeables ni transferencias.

---

## 1. Qué puede hacer un cliente

| Acción | ¿Permitida? | Condición |
|---|---|---|
| Leer una sala (`rooms/{roomId}`) | Sí | Autenticado · sala `meta/state = "active"` · `live/roster/{uid} = "active"` · sin mantenimiento |
| Leer su cartón (`roomPrivate/{roomId}/cards/{roundKey}/{uid}`) | Sí | Su propio `uid` · miembro activo · sala activa · **ronda actual** · sin mantenimiento |
| Escribir su presencia (`rooms/{roomId}/presence/{uid}`) | Sí | Su propio `uid` · miembro activo · sala activa · sin mantenimiento · **máximo 5 ranuras `s0…s4`** con `{at, tab}` |
| Leer `userRooms/{uid}/current` | Sí | Solo el propio |
| Leer `config` | Sí | Autenticado |
| Cualquier otra lectura o escritura | **No** | Denegada por defecto |

**Ningún cliente, tampoco el anfitrión,** puede escribir roles, membresía (`live/roster`), porotos (`live/scores`), bolas, premios, fase, historial, cartones, semillas, códigos de sala, límites de uso ni configuración. Esas escrituras las harán exclusivamente las Cloud Functions con Admin SDK, desde la entrega 1C.

## 2. Fuente de autoridad de membresía (O2)

- `rooms/{roomId}/live/roster/{uid}` ∈ `"active" | "left" | "removed"` es la **única** fuente de pertenencia.
- `members/{uid}` guarda solo el perfil (nombre, fecha de ingreso). Tener un registro en `members` **no** da acceso (prueba N24).
- Las funciones del servidor cambiarán `roster` en la misma transacción que verifica al anfitrión (`live.host.uid` y `epoch`), así que la remoción y la revocación de permisos son atómicas.

## 3. Revocación inmediata (verificada)

Pruebas N13, N13b, N17 y N17b, ejecutadas contra el emulador:

| Evento | Efecto comprobado sobre listeners **ya abiertos** |
|---|---|
| `roster/{uid}` pasa a `"removed"` | El servidor cancela los listeners de la sala y del cartón (`permission_denied`) y no envía datos posteriores |
| `config/maintenance = true` | Se cancela el listener del cartón propio |
| Cambia `live/roundKey` (nueva ronda) | Se cancela el listener del cartón de la ronda anterior |

## 4. Herencia de reglas

En Realtime Database un permiso concedido en un nodo **se hereda a todos sus hijos y no puede quitarse más abajo**. Por eso:
- la raíz y todas las rutas superiores (`rooms`, `roomPrivate`, `roomPrivate/{roomId}`, `…/cards`, `…/cards/{roundKey}`, `userRooms`, `userRooms/{uid}`, `roomCodes`) **no** conceden nada;
- los datos privados (cartones y semillas) viven fuera de `rooms/`;
- la prueba estática **N15** (`tests/unit/reglas-estaticas.test.js`) falla si aparece cualquier `.read`/`.write` fuera de la lista cerrada de rutas autorizadas.

## 5. Interruptor de mantenimiento

`config/maintenance = true` bloquea al instante la lectura de salas, la lectura de cartones y la escritura de presencia. Las funciones del servidor también lo respetarán desde la 1C. Solo se puede activar desde la consola o con un script de administración: los clientes no pueden escribir `config`.

## 6. Aislamiento de producción en desarrollo

| Barrera | Dónde | Prueba |
|---|---|---|
| Configuración solo para emuladores; proyecto `demo-bingo-familiar`; clave de API ficticia | `public/js/firebase-config.js` | `tests/unit/firebase-config.test.js` |
| La app se niega a arrancar fuera de `localhost`/`127.0.0.1`/`::1` | `resolveDevConfig` | Unitarias + E2E-5 |
| Si los emuladores no responden, **no inicializa Firebase** y no intenta producción | `public/js/firebase.js` | E2E-4 |
| Ninguna solicitud de red sale hacia Firebase real ni al CDN | — | E2E-3 (registra todas las solicitudes) |
| SDK servido localmente desde `public/vendor/firebase/13.4.0/`, verificado contra el paquete npm | `scripts/vendor-firebase.mjs --check` | `npm run check:vendor` en CI |
| Sin identificador, apiKey, sender id ni URLs del proyecto real en el código | — | `tests/unit/sin-produccion.test.js` |
| Proyecto demo por defecto en la CLI; ningún script despliega | `.firebaserc`, `package.json` | `tests/unit/estructura.test.js` |

## 7. Clave antigua del anfitrión

La clave que usaba la versión original se eliminó del código de desarrollo en la 1B, junto con `checkPassword` y el modal de contraseña. **Sigue presente en el historial de Git y en la rama `main` publicada**, así que debe considerarse **permanentemente comprometida y no reutilizarse** en ningún servicio. Una prueba verifica, por hash y sin escribir la clave, que no reaparezca en el código.

## 8. Pendiente para próximas entregas

| Tema | Entrega |
|---|---|
| Cloud Functions como única vía de escritura (crear y unirse a salas, motor de juego) | 1C–1D |
| Validación de nombres en el servidor (normalización Unicode) | 1C |
| Latido de presencia cada 30 s y vencimiento a los 75 s (O1, parte cliente) | 1E |
| App Check (reCAPTCHA Enterprise / Play Integrity) | Despliegue |
| Restricción de la API key real por dominio | Despliegue |
| Reglas de producción: siguen en `.read: false, .write: false` hasta un despliegue autorizado | Despliegue |
