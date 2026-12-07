# Lista de verificación para Google Play (preparación, nada activado)

Estado: **no publicado**. Publicar requiere decisiones y gastos que solo autoriza Mauricio.

## Android instalable de prueba

| Opción | ¿Viable sin costo hoy? | Detalle |
| --- | --- | --- |
| PWA instalada desde Chrome (Android) | Parcial | El `manifest.json` existe. Para que Chrome ofrezca "Instalar" hace falta HTTPS (o `localhost` vía `adb reverse`) y un *service worker*. Pendiente de agregar |
| APK de la demo con Capacitor | Sí, en un computador con Android Studio | La demo no necesita servidor. Pasos: `npm i -D @capacitor/cli @capacitor/core @capacitor/android`, `npx cap init "Bingo Familiar" cl.mauryappstudio.bingofamiliar --web-dir public`, `npx cap add android`, `npx cap open android` → *Build APK*. No se generó aquí: el entorno no tiene Android SDK |
| TWA (Trusted Web Activity) para la versión en línea | No todavía | Necesita la app desplegada en un dominio HTTPS (Firebase Hosting) y Digital Asset Links. Depende del despliegue (A10) |

## Antes de publicar

- [ ] Cuenta de desarrollador de Google Play (pago único): **aprobación de Mauricio**.
- [ ] Despliegue autorizado: Blaze, Functions, reglas nuevas, Hosting, App Check con Play Integrity.
- [ ] Nombre: **Bingo Familiar** (sin "PRO"). Ícono 512×512 y gráfico destacado 1024×500.
- [ ] Capturas de teléfono (base: `docs/capturas/`; reemplazar por las de la versión conectada).
- [ ] Política de privacidad publicada en una URL (borrador en `docs/PRIVACIDAD.md`).
- [ ] Formulario de seguridad de datos: identificador anónimo, nombre visible, sin ubicación, sin contactos, sin datos de pago.
- [ ] Clasificación de contenido (IARC): sin apuestas con dinero real; declarar "simulación de juegos de azar: no" porque no hay apuestas ni premios canjeables. Revisar con la guía vigente al momento de publicar.
- [ ] Público objetivo: familias; si se incluye a menores de 13, aplicar la política de Familias (sin anuncios personalizados, SDK certificados).
- [ ] Anuncios: declarar "no contiene anuncios" mientras no se activen.
- [ ] Compras dentro de la app: ninguna en la primera versión.
- [ ] Prueba interna (hasta 100 testers) antes de producción; Google exige prueba cerrada con testers para cuentas personales nuevas.
- [ ] Búsqueda de términos prohibidos (apuesta, pozo, saldo, recarga, dinero) vacía en la app publicada.
