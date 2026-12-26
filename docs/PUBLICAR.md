# Puesta en marcha

Requiere autorización de Mauricio y la cuenta Maury App Studio. Todo cabe en el plan gratuito Spark; no hay que activar Blaze.

**Orden importante:** si el sitio se publica desde `main`, fusionar el PR publica la app. Haz antes los pasos 1 y 2.

1. [Consola de Firebase](https://console.firebase.google.com/project/bingo-familiar-a3587/authentication) → Authentication → Comenzar → Método de acceso → **Anónimo** → Habilitar. En Configuración → Dominios autorizados, agrega `mauryappstudio-team.github.io` si no aparece.
2. Realtime Database → Reglas: guarda una copia de las reglas actuales, pega el contenido de `database.rules.json` y pulsa Publicar.
3. Fusiona el PR y espera a que se actualice el sitio.
4. Prueba con dos teléfonos en redes distintas (uno con WiFi y otro con datos móviles): crear sala, entrar con el enlace, cantar números, recargar uno de los teléfonos y llegar al bingo.

**Para volver atrás:** revierte el PR y restaura las reglas guardadas.

Si algo falla, la app muestra el código del error:

| Mensaje | Causa |
| --- | --- |
| El acceso anónimo no está activado | Falta el paso 1 |
| El servidor rechazó la operación por falta de permiso | Falta el paso 2 |
| No hay conexión con el servidor | Red del teléfono |
