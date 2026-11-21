# Auditoría de dependencias

**Fecha:** 21-11-2026 (actualizada en la Etapa 1B) · **Herramienta:** `npm audit` · **Rama:** `develop/bingo-v2`

## Actualización Etapa 1B

Se agregaron 3 dependencias de desarrollo: `firebase@13.4.0` (SDK, del que se copian
App, Auth y Database a `public/vendor/`), `@firebase/rules-unit-testing@6.0.0` y
`playwright@1.63.0`.

**Hallazgo:** aparecieron **5 alertas altas** por `@grpc/grpc-js@1.9.16`, que fija
`@firebase/firestore` (dentro de `firebase`). Avisos:
[GHSA-m9gg-hp2v-232j](https://github.com/advisories/GHSA-m9gg-hp2v-232j) y
[GHSA-f596-whhp-79r4](https://github.com/advisories/GHSA-f596-whhp-79r4)
(versiones anteriores a 1.13.6).

**Alcance:** la app **no usa Firestore** y las copias de `public/vendor/` no incluyen
Firestore ni gRPC. Aun así se corrigió, según la política de este documento.

**Corrección aplicada:** `overrides` en `package.json` que fuerza `@grpc/grpc-js@1.14.7`
(versión ya parcheada, la misma que usa `firebase-tools`) para `@firebase/firestore`.
**No** se aplicó la sugerencia de npm (bajar `firebase` a la 9.14.0, de 2022).
Resultado: **0 altas, 0 críticas**. Quedan las mismas 14 moderadas descritas abajo.
Todas las pruebas se repitieron después del cambio.

## Resumen

| Severidad | Cantidad |
|---|---|
| Crítica | 0 |
| Alta | 0 |
| **Moderada** | **14** |
| Baja | 0 |

Las 14 alertas provienen de **4 avisos de origen**. Todos están en dependencias
internas (transitivas) de **`firebase-tools`**, la herramienta de línea de comandos
que se usa **solo en el computador del desarrollador y en CI** para levantar los
emuladores.

## Avisos de origen

| Paquete | Aviso | Riesgo descrito | Cadena |
|---|---|---|---|
| `@opentelemetry/core` < 2.8.0 | [GHSA-8988-4f7v-96qf](https://github.com/advisories/GHSA-8988-4f7v-96qf) | Asignación de memoria sin límite al procesar el encabezado W3C *Baggage* recibido | `firebase-tools` → `@google-cloud/pubsub` → `@opentelemetry/core` |
| `glob` 9.0.0 – 14.0.1 | [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) | La cancelación con `AbortSignal` no detiene un recorrido del sistema de archivos ya iniciado | `firebase-tools` → `archiver`, `exegesis`, `rimraf` → `glob` |
| `minimatch` 7.0.0 – 11.0.0 | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | Denegación de servicio con patrones *glob* maliciosos | `glob` → `minimatch` |
| `uuid` < 11.1.1 | [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) | Falta verificación de límites al escribir en un *buffer* provisto (v3/v5/v6) | `firebase-tools` → `gaxios` → `uuid` |

Los otros 10 registros son los paquetes intermedios de esas mismas cadenas
(`@google-cloud/pubsub`, `archiver`, `archiver-utils`, `exegesis`, `gaxios`,
`gcp-metadata`, `google-gax`, `rimraf`, `zip-stream` y el propio `firebase-tools`).

## Alcance real

| Pregunta | Respuesta |
|---|---|
| ¿Llega algo de esto al navegador de los jugadores? | **No.** `public/` no incluye ninguna de estas dependencias |
| ¿Se despliega a producción? | **No.** Son dependencias de desarrollo (`devDependencies`) y el proyecto no despliega |
| ¿Procesan datos no confiables? | No en nuestro uso: la CLI lee archivos propios del repositorio y habla con emuladores locales en `127.0.0.1` |
| ¿Exponen un servicio a Internet? | No. Los emuladores escuchan solo en `127.0.0.1` (verificado por una prueba) |
| **Conclusión** | Riesgo **bajo y aceptado** para un entorno de desarrollo local |

## Por qué NO se aplicó `npm audit fix --force`

La "corrección" que propone npm es **bajar `firebase-tools` de la versión 15.37.0
a la 13.11.2**, dos versiones mayores atrás. Eso:

- quitaría correcciones de seguridad y compatibilidad de las versiones 14 y 15;
- podría romper los emuladores con Node 22 y Java 21;
- no resolvería el problema de fondo, que corresponde a los mantenedores de `firebase-tools`.

Las correcciones no forzadas (`npm audit fix` sin `--force`) solo afectan a paquetes
intermedios fijados por `firebase-tools` y no eliminan los avisos de origen; tampoco
se aplicaron, para no alterar el árbol de dependencias validado.

## Procedimiento de seguimiento

1. Cada vez que se actualice `firebase-tools`, ejecutar `npm audit` y actualizar este documento.
2. Si aparece una alerta **alta o crítica**, o una que afecte al código que se publica en `public/` o en `functions/` (desde la entrega 1C), detener el avance y evaluarla antes de continuar.
3. Desde la entrega 1C, auditar por separado las dependencias de `functions/`, que **sí** se desplegarán en el futuro: allí el criterio será más estricto (cero alertas altas o críticas).
