# Arquitectura de AulaTraza

AulaTraza sirve Angular 22 con renderizado en Lambda y organiza la API en microservicios de cursos, grupos, evidencias y reportes. Cada servicio tiene sus propias rutas, función, rol y logs. Se despliegan juntos en un stack por ambiente. La tabla compartida permite verificar una membresía y confirmar una decisión en una sola transacción. Esta dependencia de esquema y la entrega coordinada deben tenerse en cuenta al modificar un servicio.

```mermaid
flowchart LR
    U[Coordinación, instrucción y revisión] --> CF[CloudFront y dominio TLS]
    CF -->|HTML| SSR[Lambda Angular SSR]
    CF -->|JS y CSS| Assets[S3 privado de assets]
    CF -->|/api/*| API[API Gateway HTTP]
    U -->|Código con PKCE| C[Cognito]
    C -. JWT .-> API
    API --> H[Lambda Salud]
    API --> Cursos[Lambda Cursos]
    API --> Grupos[Lambda Grupos]
    API --> E[Lambda Evidencias]
    API --> R[Lambda Reportes]
    Cursos --> D[(DynamoDB del ambiente)]
    Grupos --> D
    R --> D
    E --> D
    E --> S[(S3 privado versionado)]
    U -. URL firmada de corta duración .-> S
```

La portada y las rutas de Angular llegan a la Lambda SSR por una Function URL protegida con IAM y OAC. S3 sirve los bundles con un segundo OAC. El HTML, la configuración OAuth del ambiente y la API se sirven sin caché compartida. La plantilla asigna la distribución al host correspondiente de `lynxpardelle.com` mediante registros A y AAAA en Route 53 y un certificado de ACM en us-east-1.

## Autoridad sobre cada operación

| Servicio | Qué lee y escribe |
| --- | --- |
| Salud | Responde a `GET /api/health` y escribe logs de operación. |
| Cursos | Consulta membresías y mantiene el catálogo actual y cada revisión con su regla de vigencia. |
| Grupos | Mantiene el grupo, su directorio de asignación y sus inscripciones. |
| Evidencias | Emite permisos de carga y descarga, comprueba el PDF, confirma la realización y conserva decisiones y recibos. |
| Reportes | Consulta por grupo y calcula vigencias sin acceso directo al bucket de evidencias. |

API Gateway comprueba la firma, emisor, audiencia y alcance del token de acceso de Cognito. El servicio obtiene el `sub` del autorizador, consulta la membresía activa en la organización de la URL y verifica la asignación al grupo. Las operaciones de escritura vuelven a comprobar estas condiciones dentro de la transacción. La administración del piloto vincula las identidades del pool a su organización mediante IAM.

## Datos e historial

| Registro | Partición | Orden |
| --- | --- | --- |
| Membresía / curso actual / grupo | `ORG#org` | `MEMBER#sub`, `COURSE#id`, `GROUP#id` |
| Revisión de curso | `ORG#org#COURSE#id` | `REV#n` |
| Grupo asignado a un usuario | `ORG#org#ASSIGNED#rol#sub` | `GROUP#id` |
| Participante / evidencia actual / autorización de carga | `ORG#org#GROUP#grupo` | `PERSON#id`, `EVIDENCE#id`, `UPLOAD#id` |
| Historial de una evidencia | `ORG#org#GROUP#grupo#EVIDENCE#id` | `REV#n` con relleno para ordenar |
| Recibo idempotente | `ORG#org` | Operación, actor y huella de la clave |

El navegador carga un PDF en `staging/` mediante un formulario firmado. El servicio lee la versión exacta, comprueba su tamaño, tipo, estructura básica y SHA-256 y copia el archivo a `evidence/`. La transacción guarda la versión, la decisión y el recibo. Las claves de archivo son deterministas para permitir reintentar después de un fallo entre S3 y DynamoDB. Un fallo permanente en ese punto puede dejar un archivo sin referencia. Antes de purgar documentos debe comprobarse el historial completo.

Cada decisión conserva el curso, su revisión, la versión del PDF y el motivo. Una corrección abre otra revisión. La lectura de un archivo histórico requiere permiso actual sobre el grupo y expira. La regla de vigencia usa fechas civiles, incluye el último día, admite duración ilimitada y separa el estado de revisión del de vigencia. El reporte permite filtrar y paginar sin bajar archivos.

## Operación y recuperación

SAM define datos separados por ambiente, cifrado, versiones de S3, PITR de DynamoDB y retención de tabla y evidencias ante eliminación del stack. Las cargas temporales expiran en siete días. Los logs de los servicios se retienen catorce días. Guardar los documentos confirmados y las copias de respaldo genera costes. La duración de conservación para el piloto debe acordarse con cada organización.

La promoción pasa por `development → testing → main`. Un revert sigue el mismo camino. La reversión de código requiere compatibilidad con los registros existentes. El ensayo de testing restaura a una tabla temporal y compara la decisión y el documento anteriores contra su huella.

[Contrato HTTP](../API.md) · [Operación](../BASE-LOCAL.md) · [Plantilla y entrega](../../infra/README.md) · [Plan](../../plan/architecture-foundation-1.md)
