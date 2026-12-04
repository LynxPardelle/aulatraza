# Despliegue de AulaTraza

| Rama | Stage SAM | Nombre público |
| --- | --- | --- |
| development | development | aulatraza-dev.lynxpardelle.com |
| testing | testing | aulatraza-test.lynxpardelle.com |
| main | production | aulatraza.lynxpardelle.com |

Cada stage usa su propio stack, pool Cognito, cliente OAuth público, tabla DynamoDB, bucket de evidencias con versiones y distribución CloudFront. La distribución obtiene el HTML de Angular SSR desde una Lambda URL autenticada con OAC y los assets desde un bucket S3 privado distinto al de evidencias. Las solicitudes a `/api/*` llegan al HTTP API sin caché. Las rutas de negocio exigen un access token del pool y comprueban la membresía dentro de los servicios.

Para generar los paquetes en local, ejecuta desde la raíz con Node 24 y SAM CLI:

```sh
npm --prefix web ci
npm run build:web
node tools/package-frontend.mjs
cfn-lint -r us-east-1 -t infra/template.yaml
sam build --template-file infra/template.yaml
```

En Windows, una ruta de checkout larga puede superar el límite del sistema al copiar tipos del SDK de AWS. En PowerShell se puede usar una carpeta corta y probar el paquete resultante:

```powershell
$samOutput = Join-Path $env:TEMP ('aulatraza-' + [guid]::NewGuid().ToString('N').Substring(0,7))
sam build --template-file infra/template.yaml --build-dir $samOutput
node tools/package-frontend.mjs (Join-Path $samOutput FrontendFunction)
```

El empaquetador invoca el adaptador real con un evento sintético para verificar HTML renderizado en servidor y configuración OAuth pública. El origen HTTPS que Angular usa para renderizar procede de la configuración del stack. El navegador usa Auth Code con PKCE y vuelve a la raíz del subdominio. Cognito admite altas por administrador. Cada usuario necesita además una membresía por organización en DynamoDB.

El job de GitHub Actions requiere dos variables de repositorio con valor exacto `true`: `ENABLE_AWS_DEPLOY` y la del carril (`ENABLE_AWS_DEPLOY_DEVELOPMENT`, `ENABLE_AWS_DEPLOY_TESTING` o `ENABLE_AWS_DEPLOY_PRODUCTION`). Una variable ausente o con otro valor mantiene cerrado ese carril. Para habilitar desarrollo y pruebas configura únicamente los dos primeros carriles junto con el interruptor global. La rama main sigue cerrada hasta configurar también el de producción. Cada GitHub Environment necesita `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ACM_CERTIFICATE_ARN` (certificado emitido en us-east-1 que cubra el hostname), `HOSTED_ZONE_ID` (zona pública de lynxpardelle.com), `SAM_ARTIFACT_BUCKET` y `CLOUDFORMATION_ROLE_ARN`. El rol OIDC debe confiar únicamente en el repositorio y el ambiente correspondientes. La primera instalación corresponde al rol de plataforma y requiere revisar el change set. Después se configura el rol OIDC de actualización con los ARNs de ese stack, el rol de CloudFormation y sus buckets de artefactos y assets. Las credenciales se obtienen únicamente en el job del ambiente.

El workflow reutiliza el paquete Angular verificado en el mismo run. En una actualización sube los assets antes de actualizar la Lambda y conserva los chunks de las revisiones anteriores. Las comprobaciones públicas recorren la portada SSR, un bundle JavaScript, la configuración OAuth, el endpoint de salud y el rechazo HTTP 401 de una ruta protegida. DNS, TLS, OIDC y la sesión Cognito de un usuario de prueba requieren verificaciones en el ambiente desplegado.

Para la primera instalación y los permisos de actualización por ambiente, sigue el [procedimiento de bootstrap OIDC](bootstrap/README.md).
