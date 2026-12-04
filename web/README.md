# AulaTraza · Consola Angular

En la raíz usa `npm run dev:api` y `npm run dev:web`. La compilación de producción genera el navegador y el servidor Angular en `web/dist/aulatraza/`. El adaptador Lambda invoca `render(request)` en `server/server.mjs`.

La configuración pública se obtiene de `/runtime-config.json`. Requiere el origen HTTPS de Cognito en `cognitoDomain` y el identificador público en `clientId`. El callback y la salida usan la raíz del origen web. El navegador usa Authorization Code con PKCE y mantiene el token de acceso en memoria hasta el cierre o el vencimiento. Si la identidad local no está configurada, la consola muestra el estado de acceso y la comprobación de salud.

El usuario introduce el identificador de organización que le entrega su coordinador. Las operaciones verifican el acceso en la API. Los PDF se envían directamente a S3 con el formulario firmado y la confirmación registra la versión recibida.

Para probar con datos ficticios, inicia `node services/local-server.mjs --demo` en la raíz y abre la consola con `npm run dev:web`. En localhost, elige **Abrir demo local** y abre la organización `demo`. Este modo usa almacenamiento de demostración y termina al cerrar el servidor.
