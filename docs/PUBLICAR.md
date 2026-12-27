# Puesta en marcha y transición

Requiere la autorización específica de Mauricio y la cuenta Maury App Studio. Todo cabe en el plan gratuito Spark; no hay que activar Blaze.

## Punto de partida (26 dic 2026, consola vista por Mauricio)

| Elemento | Estado |
| --- | --- |
| Reglas de Realtime Database | `.read=false` y `.write=false` en la raíz: nadie lee ni escribe |
| Acceso anónimo | Habilitado |
| Dominio `mauryappstudio-team.github.io` | Autorizado |
| Sitio publicado | Versión anterior, commit `a2e9570`. No puede crear salas con esas reglas |

Hoy el juego no funciona para nadie, así que publicar las reglas nuevas **no interrumpe ninguna partida**. La versión anterior no inicia sesión, por lo que seguirá sin funcionar con las reglas nuevas: solo funciona la versión nueva.

GitHub Pages publica desde `main`: **fusionar hacia `main` publica la app**.

## Secuencia

Los pasos 2 y 3 van seguidos, en la misma sesión.

1. **Respaldar, sin cambiar nada.** En la [consola](https://console.firebase.google.com/project/bingo-familiar-a3587/database):
   - Pestaña *Datos* → menú ⋮ → *Exportar JSON*. Guárdalo en privado: puede tener nombres. No lo subas a GitHub.
   - Pestaña *Reglas* → copia el texto actual en un archivo. Debe equivaler a [`reglas-respaldo-denegar-todo.json`](reglas-respaldo-denegar-todo.json). **Si es distinto, detente y avisa.**
2. **Publicar las reglas nuevas.** Ver [Cómo copiar las reglas](#cómo-copiar-las-reglas). Si la consola muestra un error, no se aplica nada: siguen las anteriores.
3. **Fusionar.** Primero el PR de reconexión hacia la rama del PR #4 (no publica nada) y después el PR #4 hacia `main` (publica). Así el sitio cambia una sola vez.
4. **Esperar a que se actualice el sitio**, hasta unos 10 minutos por la caché. Quien tenga abierta la página anterior debe recargarla. La nueva no pide saldo y sus códigos tienen 5 letras.
5. **Validar** con la lista de abajo antes de invitar a la familia.

Si el paso 3 se atrasa, no hay riesgo: las reglas nuevas ya exigen sesión y pertenencia a la sala. Al revés, fusionar sin publicar las reglas deja la app nueva mostrando «falta de permiso».

## Cómo copiar las reglas

1. Abre `database.rules.json` en GitHub, en la versión que indica el PR, y pulsa **Copy raw file** (los dos cuadrados, arriba a la derecha del archivo). No selecciones el texto con el ratón: puede quedar incompleto.
2. En la consola, Realtime Database → *Reglas*: selecciona todo, bórralo y pega.
3. Comprueba que empieza con `{`, que tiene 215 líneas y que termina con `}`. SHA-256 del archivo: `b2694ed05b13588bc25cbf855cac6c9d624cd640219cc5cf4d19e0483b082853`.
4. Antes de publicar, en *Zona de pruebas de reglas*, comprueba que se **deniegan**: leer `/`, leer `/rooms` y escribir en `/rooms/ABCDE`, todo sin autenticación.
5. Pulsa *Publicar*.

## Datos anteriores

- La app no borra ni migra nada.
- Las salas antiguas tienen códigos de 4 letras. Con las reglas nuevas quedan guardadas, pero ninguna persona puede leerlas ni cambiarlas desde la app. Se siguen viendo en la consola.

## Validación del sitio publicado

Con dos teléfonos en **redes distintas**: A con WiFi y B con datos móviles, WiFi apagado.

- [ ] A abre el sitio y ve «Conectado».
- [ ] A crea una sala y envía el enlace por WhatsApp. B entra con él.
- [ ] A inicia y canta 5 números: B ve los mismos.
- [ ] B recarga la página: recupera sala, cartón y números.
- [ ] B activa el modo avión 30 segundos: A lo ve «Desconectado». Al volver, B recibe lo que faltaba y aparece una sola vez.
- [ ] B sale. Vuelve a unirse y activa el modo avión justo al pulsar «Unirme»: tras unos 12 segundos ve que el ingreso está sin confirmar o que no hay conexión. Al volver la red, entra solo o puede reintentar, sin duplicarse.
- [ ] Se juega hasta el bingo: ambos ven a la misma persona ganadora.
- [ ] A cierra la sala: B recibe el aviso.

## Volver atrás

A un estado seguro, sin abrir permisos y sin borrar datos:

1. Realtime Database → *Reglas*: pega [`reglas-respaldo-denegar-todo.json`](reglas-respaldo-denegar-todo.json) y publica. El acceso se corta de inmediato y los datos se conservan.
2. Si además hay que retirar la app nueva, revierte en GitHub la fusión del PR #4 (botón *Revert*). Vuelve el sitio de `a2e9570`, que **no puede crear salas**: es un estado seguro, no uno que funcione.

Nunca uses `true` en `.read` o `.write` de la raíz para «arreglar» un error: abriría la base a cualquiera.

No hace falta desactivar el acceso anónimo ni restaurar el JSON exportado: ningún paso borra datos.

## Mensajes de error

| Mensaje | Causa |
| --- | --- |
| El acceso anónimo no está activado | Authentication → Método de acceso → Anónimo |
| El servidor rechazó la operación por falta de permiso | Faltan las reglas del paso 2 |
| No hay conexión con el servidor | Red del teléfono. No se escribió nada |
| Todavía no sabemos si quedaste dentro de la sala | Se cortó la red durante el ingreso. Se resuelve solo al volver, o se puede cancelar |
