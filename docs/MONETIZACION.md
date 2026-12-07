# Monetización: principios y preparación (nada activado)

## Principios obligatorios

- Los porotos **nunca** se venden, compran, transfieren ni canjean, y no se apuestan.
- Sin cajas de botín ni premios aleatorios pagados.
- Lo pagado sería **solo cosmético** (temas de cartón, bolas, avatares) y no da ventaja de juego.
- Sin anuncios en la primera versión. Si se agregan: no personalizados para menores, nunca durante una ronda.

## Qué ya existe

- Temas de cartón gratuitos en la demo ("Clásico", "Mar", "Cordillera"), como base visual del catálogo.
- En el modelo de datos están reservados y denegados por reglas: `catalog/`, `inventory/`, `purchases/`, `members/{uid}/cosmetics`.
- La idempotencia de `createRoom` (X5) sirve de patrón para compras: una compra = un `requestId` verificado una sola vez en el servidor.

## Integración futura (requiere aprobación)

1. **Compras (Google Play Billing):** el cliente compra; una función `verifyPurchase` valida el token con la API de Google Play Developer y escribe `inventory/{uid}`. Necesita cuenta de servicio y la cuenta de Play: no se configuró nada.
2. **Anuncios (AdMob):** solo recompensados y opcionales, por ejemplo "ver un anuncio para desbloquear un tema por un día". Requiere cuenta AdMob y declarar anuncios en Play.
3. **Ingreso sin anuncios:** compra única "Pack familiar" con todos los temas.
