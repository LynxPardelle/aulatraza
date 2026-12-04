---
goal: Establecer la base serverless y el plan de AulaTraza
version: '2.1'
date_created: 2026-11-19
last_updated: 2026-12-03
owner: ZooBeriah Systems
status: 'In progress'
tags: [architecture, serverless, product]
---

# Plan de arquitectura y entrega de AulaTraza

![Estado en curso](https://img.shields.io/badge/status-in_progress-yellow)

AulaTraza permite a una organización saber qué capacitación sigue vigente y qué versión del documento respalda cada decisión. La [beta por invitación](https://aulatraza.lynxpardelle.com) está desplegada en producción. La [versión v0.1.0-beta.1](https://github.com/LynxPardelle/aulatraza/releases/tag/v0.1.0-beta.1) corresponde al commit `d415f1713f24ff0831a381c8cd33060496aefc87`. El [registro de verificación](../docs/VERIFICACION.md) identifica las pruebas por ambiente. El recorrido comercial se describe en [Producto](../docs/PRODUCTO.md).

## 1. Requirements & Constraints

- **REQ-001** Exponer salud mediante `GET /api/health` e identificar producto y ambiente.
- **REQ-002** Probar curso y revisión, evidencia faltante, revocación y vigencia civil.
- **SEC-001** Verificar identidad, pertenencia y permiso por recurso antes de habilitar rutas de negocio.
- **CON-001** Promover `development → testing → main` a los ambientes `development`, `testing` y `production`.
- **CON-002** Mantener cuenta, ARN y secretos fuera de los archivos de ambientes.
- **PAT-001** Persistir mutaciones con control de versión y recibo idempotente.
- **REQ-003** Identificar retención, restauración y costes de los recursos conservados.

## Arquitectura cloud que entrega este plan

CloudFront recibe las solicitudes HTTPS. Una Lambda privada para CloudFront renderiza Angular en el servidor e hidrata la aplicación en el navegador. Los bundles públicos salen de un bucket S3 privado con OAC. El comportamiento `/api/*` conserva el token de acceso y enruta a API Gateway. Cognito autentica al usuario y cada servicio autoriza la operación con la membresía vigente y el grupo solicitado.

| Unidad de ejecución | Responsabilidad y datos |
| --- | --- |
| Frontend Angular SSR | HTML, hidratación y configuración pública de Cognito por ambiente. |
| Salud | Estado del proceso y ambiente, accesible sin sesión. |
| Cursos | Catálogo y revisiones inmutables con su política de vigencia. |
| Grupos | Grupos, asignación de instructores y revisores e inscripciones. |
| Evidencias | Cargas privadas, fijación de versión e integridad, recibos y decisiones de revisión. |
| Reportes | Consulta paginada por grupo y cálculo de vigencia sobre la revisión aceptada. |

Cada unidad tiene una Lambda y un rol propios. Se usa una tabla DynamoDB por ambiente para poder verificar membresía y estado dentro de la misma transacción. El bucket de evidencias está separado del de archivos web. El primer incremento se publica como un stack SAM por ambiente. La arquitectura detallada documenta los límites de esta separación y cómo verificarla.

| Rama | Ambiente | Host |
| --- | --- | --- |
| `development` | Desarrollo | `aulatraza-dev.lynxpardelle.com` |
| `testing` | Pruebas | `aulatraza-test.lynxpardelle.com` |
| `main` | Producción | `aulatraza.lynxpardelle.com` |

## 2. Implementation Steps

### Implementation Phase 1

- **GOAL-001** Completar el arranque local, la regla pura y la plantilla validada.

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-001 | Implementar `services/domain/course-evidence.mjs` y pruebas con fixtures ficticios. Comprobar los límites de fecha o versión correspondientes. | Sí | 2026-11-19 |
| TASK-002 | Definir SAM en `infra/template.yaml`, ambientes en `infra/environments.json` y configuración separada en `infra/samconfig.toml`. Validar con cfn-lint en us-east-1. | Sí | 2026-11-19 |
| TASK-003 | Documentar producto, arquitectura, retención, diagrama y ADR en `docs/`. | Sí | 2026-11-19 |
| TASK-004 | Integrar salud, comandos locales, consola Angular y comprobaciones de configuración. Ejecutar `npm test`, `npm run check:config`, `npm run test:web` y `npm run build:web`. | Sí | 2026-11-19 |

### Implementation Phase 2

- **GOAL-002** Incorporar identidad y la primera porción de negocio. Depende de la fase 1.

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-005 | Añadir Cognito y una lectura protegida de cursos en `services/courses/`. Probar identidad, pertenencia y rechazo cruzado de organizaciones. | Completada. PKCE y catálogo en testing y producción. Acceso entre organizaciones rechazado en testing. | 2026-12-03 |
| TASK-006 | Implementar grupos e inscripciones en `services/groups/`, con roles de coordinador, instructor y revisor. Validar que el instructor sólo accede a su grupo. | Completada. Alta e inscripción en testing, autorías separadas de instructor y revisor y 403 para un grupo ajeno. | 2026-12-03 |
| TASK-007 | Añadir a `web/` catálogo y lista de grupos desde esas rutas. Verificar estados vacío, sin permiso y error recuperable. | Completada. Catálogo, grupos y denegación comprobados en Chrome contra AWS. El reintento por fallo transitorio está cubierto por pruebas Angular. | 2026-12-03 |

### Implementation Phase 3

- **GOAL-003** Completar el flujo piloto y demostrar recuperación. Depende de la fase 2.

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-008 | Implementar staging de documentos, verificación de integridad y confirmación idempotente en `services/evidence/`. Guardar versión S3 y decisión del revisor por revisión de registro. | Completada. En testing se confirmó la subida a S3 y la descarga histórica con el SHA-256 original. La repetición de la confirmación está cubierta por pruebas de recibos. | 2026-12-03 |
| TASK-009 | Implementar reporte de vigencias y exportación paginada con acceso por grupo en `services/reports/` y `web/`. Completar AC-01 a AC-06 de producto. | Completada. AWS devolvió el historial y el CSV del grupo con estado, participante, curso y revisión. Las pruebas locales cubren paginación, límites de vigencia y reintentos. | 2026-12-03 |
| TASK-010 | Ejercitar restauración de tabla y versiones S3 en testing, acordar la retención del piloto y comprobar que una corrección conserva la evidencia de la decisión previa. | Parcial. Restauración PITR, versión S3 y SHA-256 verificados en testing. Pendiente acordar la retención con el comprador. | 2026-12-03 |

### Entrega del sitio y validación operativa

| Task | Criterio de cierre | Estado |
| --- | --- | --- |
| TASK-011 | Empaquetar SSR, invocar el handler con el bundle de producción y verificar HTML de Angular. Validar plantilla, rutas CloudFront, archivos privados y JWT. | Completada. SAM empaquetó las seis Lambdas, CloudFront sirvió HTML de Angular y las rutas protegidas exigieron sesión. |
| TASK-012 | Desplegar el artefacto promovido, comprobar DNS, TLS, SSR, assets, salud y acceso protegido por ambiente. | Completada en desarrollo, testing y producción. Bundle contrastado con CI y acceso autenticado de navegador en testing y producción. |
| TASK-013 | Recorrer con identidades del piloto el alta de curso, inscripción, carga, decisión y exportación. Acordar la retención con el comprador antes de usar documentos reales. | Recorrido técnico completado con usuarios ficticios en testing. Pendiente realizar el piloto con una organización real después del acuerdo de retención. |

## 3. Alternatives

- **ALT-001** Usar un servidor de proceso permanente y una base relacional. Ofrece consultas flexibles y requiere operar y escalar ese proceso.
- **ALT-002** Construir todas las funciones antes de probar un piloto. Vincula la validación comercial a un alcance de mayor tamaño.
- **ALT-003** Orquestar cada comando con Step Functions. Su aportación se evaluará cuando exista una espera, compensación o proceso prolongado.

## 4. Dependencies

- **DEP-001** Node.js 24 para servicios y herramientas y Angular 22.3 con NgRx SignalStore 22.0.1 para la consola.
- **DEP-002** AWS SAM y una identidad AWS seleccionada para comprobar un cambio remoto por ambiente.
- **DEP-003** Cognito y roles de aplicación al incorporar rutas de negocio. Los fixtures del piloto siguen siendo ficticios hasta verificar el aislamiento.

## 5. Files

- **FILE-001** `infra/template.yaml` define la salud y los datos reservados por stack.
- **FILE-002** `services/domain/course-evidence.mjs` calcula el comportamiento de dominio.
- **FILE-003** `docs/architecture/ARCHITECTURE.md` fija fronteras, transacciones, costes y recuperación.
- **FILE-004** `web/` y `services/health/` implementan la superficie de arranque.

## 6. Testing

- **TEST-001** Ejecutar `node --test services/domain/*.test.mjs` con los casos límite reales de la regla.
- **TEST-002** Ejecutar pruebas de salud y de la consola y validar el esquema de ambientes y SAM.
- **TEST-003** Añadir pruebas de permisos entre organizaciones o sesiones, conflictos de versión y repetición de solicitudes antes de publicar la ruta correspondiente.
- **TEST-004** Probar restauración de un fixture en testing y verificar el reporte de recuperación antes del piloto.

## 7. Risks & Assumptions

- **RISK-001** Cambiar la regla de vigencia del curso o el archivo después de revisar requiere conservar la revisión y política originales.
- **RISK-002** Los recursos con retención, el PITR y los logs generan costes mientras existen.
- **ASSUMPTION-001** La primera versión comercial opera con un comprador y un grupo piloto de alcance definido. El modelo de precio se validará con ese comprador.

## 8. Related Specifications / Further Reading

- [Producto y aceptación](../docs/PRODUCTO.md)
- [Arquitectura](../docs/architecture/ARCHITECTURE.md)
- [ADR 0001](../docs/architecture/adr/0001-fundacion-serverless.md)
- [AWS SAM](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/what-is-sam.html)
