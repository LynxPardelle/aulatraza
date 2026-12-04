# API de AulaTraza

Las rutas de negocio parten de `/api/orgs/{orgId}`. API Gateway verifica el JWT de Cognito. Cada Lambda exige un access token, lee su `sub` y consulta con consistencia fuerte la membresía activa de esa organización en DynamoDB. Las cuentas se aprovisionan por separado. El cliente no elige su rol mediante parámetros HTTP.

| Método y ruta relativa | Uso | Acceso |
| --- | --- | --- |
| GET /courses | Catálogo, con política y revisión actuales | Miembro activo |
| POST /courses | Nueva revisión inmutable con `id,title,description,validityDays,expectedRevision` | Coordinación |
| GET /groups | Directorio de grupos accesibles al miembro | Miembro activo |
| POST /groups | Alta con `id,name,instructorSubs,reviewerSubs` | Coordinación |
| GET /groups/{groupId}/participants | Participantes inscritos | Acceso al grupo |
| POST /groups/{groupId}/participants | Inscripción con `id,name` | Coordinación |
| POST /groups/{groupId}/uploads | Formulario temporal para cargar un PDF | Coordinación o instructor asignado |
| POST /groups/{groupId}/evidence | Confirmar una realización o reemplazar su archivo | Coordinación o instructor asignado |
| GET /groups/{groupId}/evidence/{evidenceId}/download?revision=N | Descargar el archivo exacto asociado a la revisión del registro | Acceso al grupo |
| POST /groups/{groupId}/evidence/{evidenceId}/review | Aceptar, rechazar o revocar con motivo y revisión esperada | Coordinación o revisor asignado |
| GET /groups/{groupId}/evidence/{evidenceId}/history | Historial de archivos y decisiones, de la primera revisión a la última | Acceso al grupo |
| GET /groups/{groupId}/report | Registros actuales del grupo, decisión y vigencia en la fecha consultada | Acceso al grupo |

Los identificadores admiten entre 1 y 80 caracteres ASCII. Empiezan con letra o número y después admiten también guion y guion bajo. Los roles de las membresías son `coordinator`, `instructor` y `reviewer`. La autorización de grupo de los dos últimos requiere, además, su asignación en el grupo. Para crear un curso se envía `expectedRevision: 0`. Un cambio usa la última revisión leída. `validityDays` admite un entero positivo de hasta 36 500 o `null` para vigencia sin caducidad. Un grupo admite hasta 97 asignaciones de personal para registrar en una sola transacción el grupo y los índices de sus integrantes.

## Recorrido de una evidencia

1. Enviar al endpoint de cargas `contentType: "application/pdf"`, `size` en bytes (hasta 5 MiB) y `sha256` codificado en base64. La respuesta contiene `uploadId,url,fields`.
2. Enviar los campos devueltos a S3 en un formulario POST multipart, con `file` al final. El formulario vence a los cinco minutos y fija la clave, tamaño, tipo declarado y checksum. Conservar la cabecera `x-amz-version-id` de S3.
3. Enviar a `/evidence` los campos `id,participantId,courseId,courseRevision,completedOn,expectedRevision,uploadId,sourceVersionId`. La primera confirmación usa `expectedRevision: 0`. El actor que confirma debe ser el que pidió la carga. El servicio comprueba inscripción, revisión, fecha civil, tamaño, cabecera/final de PDF y SHA-256 de la versión recuperada. Esas comprobaciones de formato e integridad no analizan el contenido documental.
4. Un revisor inspecciona la revisión exacta mediante `/download?revision=N`. Su enlace temporal vence a los dos minutos. Envía `expectedRevision,decision,reason` a `/review`. Las decisiones `accepted` y `rejected` requieren un registro pendiente. `revoked` requiere uno aceptado.
5. Un reemplazo reutiliza el ID de la realización, participante y curso, con su revisión de registro actual y una nueva carga. El registro vuelve a pendiente. El historial conserva la decisión anterior, su motivo, el actor, la revisión del curso y la versión exacta de S3.

Confirmación y revisión requieren la cabecera `Idempotency-Key`, con la misma clave y cuerpo al reintentar. La transacción conserva recibo, revisión actual e historial, y vuelve a comprobar pertenencia y asignación. Un reintento idéntico devuelve la respuesta guardada. Reutilizar la clave con otros datos o basarse en una revisión obsoleta produce `409`. Catálogo, grupos e inscripciones admiten esa cabecera y, si se omite, identifican la operación por el recurso y su revisión. La solicitud de un nuevo formulario crea una carga independiente.

Las fichas temporales de carga vencen a los siete días. La misma versión temporal se archiva con una clave de destino determinista y escritura condicional. Si DynamoDB falla después de archivar en S3, el reintento recupera esa misma versión. Una copia archivada sin confirmación debe reconciliarse contra los registros e historiales antes de cualquier eliminación. El prefijo de archivo permanente no tiene la caducidad automática de staging.

## Consultas

Las listas devuelven `{items,nextCursor}`, aceptan `limit` entre 1 y 100 (30 por defecto) y `cursor` para continuar. Las consultas usan claves de la organización y del grupo autorizado. El reporte acepta los filtros opcionales `courseId`, `participantId` y `onDate` (fecha civil, por defecto hoy en UTC). Se continúa mientras exista cursor, aunque una página filtrada llegue vacía. El CSV de la consola recorre estas páginas. Los resultados del reporte incluyen la revisión del curso y del registro, identificación del participante, fecha de realización, decisión, motivo, versión del archivo y vigencia. La descarga privada se autoriza por separado.

Una realización pendiente de revisión o rechazada tiene `validityStatus: null`. En las aceptadas, la política histórica usa fechas civiles y conserva el día final como vigente. Un registro aceptado con fecha de realización futura aparece pendiente de vigencia. Una revocación aparece como `revoked`.

Los cuerpos de error incluyen `message`. Una sesión ausente/inválida devuelve `401`, una membresía o asignación insuficiente `403`, los campos inválidos `400` y una carga temporal caducada `410`.
