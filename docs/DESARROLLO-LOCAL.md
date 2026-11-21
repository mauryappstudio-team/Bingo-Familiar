# Desarrollo local — Bingo Familiar Chile

Guía para preparar el entorno y ejecutar el proyecto **en su computador, sin costo**.
Todo funciona con **Firebase Emulator Suite**: no se usa el proyecto real de Firebase,
no se necesita el plan Blaze y no se publica nada.

> Bingo Familiar es un juego **exclusivamente recreativo**: se juega por porotos
> virtuales sin valor monetario. No existen apuestas, pozos, recargas ni premios canjeables.

---

## 1. Requisitos (todos gratuitos)

| Herramienta | Versión | Para qué | Cómo verificar |
|---|---|---|---|
| Node.js | **22.13 o superior** (LTS 22 o 24) | Herramientas y pruebas | `node -v` |
| npm | La que trae Node | Instalar dependencias | `npm -v` |
| Java JDK | **21** recomendado (mínimo 11) | Emulador de Realtime Database | `java -version` |
| Git | Cualquiera reciente | Control de versiones | `git --version` |

- **Java:** Temurin 21 (https://adoptium.net) es gratuito.
- **No hace falta** instalar `firebase-tools` de forma global: viene como dependencia del proyecto y se ejecuta con `npx firebase …` o con los scripts de npm.

## 2. Instalación

```bash
git clone https://github.com/mauryappstudio/Bingo-Familiar.git
cd Bingo-Familiar
git checkout develop/bingo-v2
npm ci
```

`npm ci` instala exactamente las versiones de `package-lock.json`.

## 3. Comandos

| Comando | Qué hace | Requiere emuladores |
|---|---|---|
| `npm run emulators` | Inicia Auth, Realtime Database, Hosting y la interfaz de los emuladores | — |
| `npm run verify` | Lint + tipos + núcleo compartido + SDK copiado + pruebas unitarias | No |
| `npm run test:unit` | Solo pruebas unitarias | No |
| `npm run test:emulators` | Inicia los emuladores y ejecuta las pruebas de humo y **de reglas de seguridad** | Los inicia solo |
| `npm run test:e2e` | Inicia los emuladores y ejecuta las pruebas **en navegador** (Chromium) | Los inicia solo |
| `npm run sync-shared` | Copia `shared/bingo-core.js` a sus destinos | No |
| `npm run check:shared` | Verifica que las copias del núcleo sean idénticas | No |
| `npm run vendor-firebase` | Copia el SDK de Firebase desde `node_modules` a `public/vendor/` | No |
| `npm run check:vendor` | Verifica que el SDK copiado no haya sido alterado | No |
| `npm run lint` / `npm run typecheck` | Calidad del código y tipos (JSDoc + `@ts-check`) | No |

**Antes de `npm run test:e2e` por primera vez** (descarga Chromium, gratis):

```bash
npx playwright install chromium
```

## 4. Abrir la app en local

```bash
npm run emulators
```

Luego abra:

| Servicio | Dirección |
|---|---|
| App (Hosting local) | http://127.0.0.1:5000 |
| Interfaz de los emuladores | http://127.0.0.1:4000 |
| Realtime Database (emulador) | 127.0.0.1:9000 |
| Authentication (emulador) | 127.0.0.1:9099 |

Detener: `Ctrl + C`.

> **Estado en la entrega 1B:**
> - La app se conecta **solo** a los emuladores locales del proyecto `demo-bingo-familiar`. No contiene la configuración de producción.
> - Al abrirla obtiene una **identidad anónima** que se conserva al recargar. El indicador bajo el título muestra "🟢 Emulador local · jugador XXXXXX".
> - Si los emuladores no están encendidos, muestra "🔴 Emuladores no disponibles" y **no se conecta a nada más**.
> - Si se abre desde otro dominio que no sea este equipo, se niega a arrancar.
> - "Crear sala" y "Unirse a sala" muestran un aviso: se habilitan en la **entrega 1C**, cuando existan las funciones del servidor. Las reglas ya impiden cualquier escritura directa de juego desde el navegador.

### Probar con teléfonos en la red de la casa (más adelante)

Los emuladores escuchan solo en `127.0.0.1` por seguridad. Para la prueba manual con teléfonos
(entrega 1F) se documentará cómo exponerlos temporalmente en la red Wi-Fi local. No lo haga en
redes públicas.

## 5. Estructura

```
public/                 Archivos que publica Hosting (la app)
  index.html            App (sin clave de anfitrión desde la 1B)
  manifest.json, icon*.png
  js/firebase-config.js Configuración solo para emuladores + bloqueo de producción
  js/firebase.js        Inicialización segura (falla si no hay emuladores)
  js/auth.js            Identidad anónima persistente
  js/app-bootstrap.js   Arranque y estado de conexión
  js/shared/            Copia generada del núcleo (no editar)
  vendor/firebase/      SDK de Firebase servido localmente (no editar)
shared/bingo-core.js    Núcleo compartido canónico: lógica pura del juego
scripts/sync-shared.mjs Sincroniza y verifica las copias del núcleo
scripts/vendor-firebase.mjs  Copia y verifica el SDK de Firebase
tests/rules/            Pruebas de reglas de seguridad (R1–R8, N1–N30)
tests/e2e/              Pruebas en navegador (E2E-1 a E2E-7)
tests/unit/             Pruebas unitarias (sin red)
tests/emulator/         Pruebas contra los emuladores
database.rules.json     Reglas de seguridad completas (solo se cargan en los emuladores)
firebase.json           Configuración de Hosting, base de datos y emuladores
.firebaserc             Proyecto por defecto: demo-bingo-familiar (solo emuladores)
.github/workflows/      CI: se ejecuta en ramas develop/** y pull requests
```

## 6. Protecciones incorporadas

- **Proyecto `demo-bingo-familiar`:** los proyectos con prefijo `demo-` solo funcionan con emuladores; Firebase rechaza cualquier intento de usar servicios reales.
- **Ningún script de npm despliega** (una prueba lo verifica).
- **Emuladores solo en `127.0.0.1`** (una prueba lo verifica).
- **Reglas de seguridad** probadas en el emulador (ver `docs/SEGURIDAD.md`). Las reglas de **producción** siguen cerradas (`read=false`, `write=false`) y no se modifican.
- **SDK de Firebase local** (sin CDN), verificado contra el paquete npm.
- **La app se niega a arrancar** fuera de este equipo y nunca se conecta a producción.
- **Núcleo puro:** ESLint prohíbe `Math.random`, `Date.now` y APIs del navegador en `shared/`.

## 7. Problemas conocidos

| Síntoma | Causa | Solución |
|---|---|---|
| `Unable to parse JSON: … "request bl…"` al iniciar el emulador de base de datos | Red con **proxy corporativo**: `firebase-tools` envía también las solicitudes a `127.0.0.1` por el proxy (ignora `NO_PROXY`) | Ejecutar sin la variable de proxy en esa terminal, o en una red sin proxy. En una casa normal no ocurre |
| `java: command not found` | Falta el JDK | Instalar Temurin 21 |
| `EBADENGINE` / Vitest no inicia | Node menor a 22.13 | Actualizar Node |
| Puerto ocupado (5000, 9000, 9099, 4000) | Otro programa lo usa (en macOS, AirPlay usa el 5000) | Cerrar ese programa o cambiar el puerto en `firebase.json` |
| `npm audit` muestra 14 alertas moderadas | Dependencias internas de `firebase-tools` (herramienta local, no se publica) | Ver `docs/DEPENDENCIAS-AUDITORIA.md`; no usar `npm audit fix --force` |

## 8. Costo

Todo lo anterior cuesta **US$0**: los emuladores corren en su computador. CI en GitHub
Actions es gratuito para repositorios públicos (en privados usa los minutos gratuitos
mensuales). El plan Blaze solo será necesario para el despliegue en producción, que
requiere una autorización aparte.
