# audit.ranuk.dev (Worker `ranuk-audit`) — fuente desplegada

Copia exacta de lo que corre en Cloudflare (bajada con la API el 30/11/2026; no existía en disco).
Desplegar: PUT multipart a `accounts/<id>/workers/scripts/ranuk-audit` con
`metadata={"main_module":"worker.js","compatibility_date":"2026-09-01","keep_bindings":["secret_text","plain_text"]}`.
Antes: `cp worker.js /tmp/c.mjs && node --check /tmp/c.mjs`.

30/11: los bloques "código antes" de WCAG 4.1.2 y <h1> muestran el fragmento REAL del sitio
(antes era un carrito genérico igual para todos los dominios).
