# Prueba de beta en AWS

`cloud-beta.py testing` comprueba el acceso por Cognito con PKCE, el aislamiento entre dos organizaciones ficticias, el registro de curso, grupo y participante, la aprobación del PDF y la descarga del histórico y el CSV en Chromium. En `production` se limita al inicio de sesión, catálogo de una organización temporal y salida.

Usa Python con boto3, Node, Chromium y playwright-core. Si la biblioteca y el navegador se encuentran fuera de su ruta normal, indica las rutas con `AULATRAZA_PLAYWRIGHT` y `AULATRAZA_CHROME`. Selecciona el perfil AWS mediante la configuración existente. El entorno se deduce del stack `aulatraza-{stage}`. La ejecución requiere permisos para administrar las cuentas de QA del pool, las filas temporales de DynamoDB y las versiones S3 de la organización de prueba. Nunca recibe los datos de acceso de un usuario real.

Las identidades se crean con invitaciones suprimidas y contraseñas aleatorias que pasan al proceso hijo por entrada estándar. Al terminar, se retiran las identidades, las filas y las versiones de archivos creadas para la prueba. Se imprime el identificador aleatorio para facilitar la limpieza manual si se interrumpe el proceso.

Para invitar al administrador de la beta solicita el correo y el identificador de organización por el canal acordado. Con su autorización, un operador crea el usuario en el pool de producción con invitación de Cognito y otorga su membresía `coordinator` con `tools/membership.py`. Cognito gestiona el cambio de la contraseña temporal.
