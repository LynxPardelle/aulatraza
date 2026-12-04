# AulaTraza

AulaTraza permite a un coordinador comprobar qué capacitación sigue vigente y abrir el PDF exacto que respaldó la decisión de un revisor. Cada expediente conserva el curso, su revisión, el grupo, el participante y el historial de evidencias. La consola incluye carga de PDF, revisión, filtros y exportación CSV.

[Abrir la beta por invitación](https://aulatraza.lynxpardelle.com) · [Guía de acceso y primer expediente](docs/BETA.md) · [Versión v0.1.0-beta.1 en GitHub](https://github.com/LynxPardelle/aulatraza/releases/tag/v0.1.0-beta.1)

## Probar con datos ficticios

Requiere Node 24.15 o posterior dentro de la línea 24. Desde la raíz:

```sh
npm --prefix services ci
npm --prefix web ci
npm run dev:demo
```

En otra terminal ejecuta `npm run dev:web`, abre http://localhost:4200 y selecciona **Abrir demo local**. La organización de prueba es `demo`. Crea un curso y un grupo, inscribe una persona ficticia y adjunta un PDF ficticio. El reporte del grupo permite revisar el archivo por versión, aceptar la evidencia y exportar las vigencias. Reiniciar la API borra la demo.

## Arquitectura y entrega

Angular se renderiza en una Lambda detrás de CloudFront. S3 privado sirve los assets. API Gateway y Cognito dan acceso a cuatro microservicios Lambda de cursos, grupos, evidencias y reportes. DynamoDB guarda membresías, expedientes y recibos. Un bucket privado distinto conserva las versiones de evidencia. Cada ambiente tiene un stack SAM propio.

```sh
npm test
npm run check:config
npm run test:web
npm run package:web
cfn-lint -r us-east-1 -t infra/template.yaml
sam build --template-file infra/template.yaml
node tools/package-frontend.mjs .aws-sam/build/FrontendFunction
```

| Para consultar | Documento |
| --- | --- |
| Alcance y aceptación | [Producto](docs/PRODUCTO.md) |
| Servicios, datos y autorización | [Arquitectura](docs/architecture/ARCHITECTURE.md) y [contrato HTTP](docs/API.md) |
| Estado por tarea | [Plan](plan/architecture-foundation-1.md) |
| Demo, membresías y recuperación | [Operación](docs/BASE-LOCAL.md) |
| Entrega con GitHub y AWS | [Promoción](docs/promocion.md) y [preparación de infraestructura](infra/README.md) |
| Pruebas y verificaciones | [Registro](docs/VERIFICACION.md) |
