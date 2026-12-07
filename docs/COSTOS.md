# Costos (estimación, sin garantías)

| Etapa | Servicio | Costo |
| --- | --- | --- |
| Desarrollo y pruebas (ahora) | Emulator Suite, demo local, CI de GitHub en repositorio público | $0 |
| Producción (no autorizado) | Cloud Functions | Requiere plan **Blaze** (pago por uso con cuota gratuita mensual). Una familia jugando unas horas por semana debería quedar dentro de la cuota, pero no está garantizado |
| Producción | Realtime Database, Hosting, Authentication anónima | Cuotas gratuitas del plan; el `live` de una sala pesa ~5 KB |
| Producción | Artifact Registry / Cloud Build (imágenes de Functions) | Pequeño costo de almacenamiento posible; configurar limpieza de imágenes |
| Publicación | Cuenta de Google Play | Pago único |

Controles ya en el código: `maxInstances: 5` por función, límites de crear/unirse por usuario, interruptor `config/maintenance`. Las alertas de presupuesto de Google **solo avisan, no cortan el gasto**.
