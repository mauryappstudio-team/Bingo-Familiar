# Bingo Familiar

Bingo recreativo de 75 números para jugar en familia, cada uno en su teléfono y desde cualquier red. Sin dinero: se juega por dos figuras y el cartón completo.

- **App:** `index.html`, `css/` y `js/`, sin compilación. El SDK de Firebase está en `vendor/`.
- **`js/nucleo.js`:** reglas del bingo. **`js/sala.js`:** datos de la sala. **`js/app.js`:** interfaz.
- **`database.rules.json`:** se genera con `npm run reglas`. No se edita a mano.
- **Puesta en marcha en Firebase:** [docs/PUBLICAR.md](docs/PUBLICAR.md).

## Desarrollo

Requiere Node 22 y Java.

```bash
npm install
npm test             # lógica, reglas, cortes de red y partida entre dos navegadores, contra emuladores
npm run emuladores   # y abrir http://127.0.0.1:5000/?emulador=1
```

Los emuladores solo se activan en el propio equipo y con `?emulador=1`; en cualquier otro caso la app usa el proyecto real.

## Límites conocidos

- El teléfono del anfitrión sortea los números. Las reglas del servidor impiden repetirlos, cambiar cartones ya iniciada la ronda o cobrar un premio incompleto, pero no comprueban que el sorteo sea al azar.
- Si se borran los datos del navegador se pierde la identidad anónima, y con ella el lugar en la sala.
- Las salas vencen a las 24 horas. Sus datos quedan guardados hasta que el anfitrión cierra la sala o alguien reutiliza el código.
