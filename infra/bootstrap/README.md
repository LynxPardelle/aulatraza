# Acceso AWS para entregar AulaTraza

Al evaluar la plantilla del producto, CloudFormation necesita permiso para expandir el transform regional `Serverless-2016-10-31` y consultar la zona declarada en el parámetro `HostedZoneId`. El rol de ejecución permite `cloudformation:CreateChangeSet` sólo sobre ese transform y `route53:GetHostedZone` sobre la zona física del stack. Los registros DNS los administra la identidad de plataforma.

Cada ambiente utiliza un bucket privado para paquetes SAM, un rol OIDC para GitHub Actions y un rol de ejecución para CloudFormation. La primera instalación la realiza el operador de plataforma con su identidad autorizada. Después, las entregas ordinarias actualizan las seis Lambdas existentes y los archivos públicos de Angular. Se adopta la separación de roles de SedePulso.

**Preparación inicial.** Elegir un ambiente y verificar la cuenta objetivo con STS, el certificado ACM de us-east-1, la zona pública y el nombre del host. Los comandos siguientes usan Bash, AWS CLI, SAM, Node 24 y GitHub CLI desde la raíz del repositorio. `AWS_PROFILE` selecciona la identidad de plataforma y `ACM_CERTIFICATE_ARN` y `HOSTED_ZONE_ID` contienen los valores públicos del ambiente. Mantener la entrega automática desactivada durante la instalación.

```bash
export AWS_REGION=us-east-1
stage=development
stack=aulatraza-$stage
aws sts get-caller-identity
aws cloudformation deploy --stack-name "$stack-artifacts" \
  --template-file infra/bootstrap/artifacts.yaml --parameter-overrides "Stage=$stage"
bucket=$(aws cloudformation describe-stacks --stack-name "$stack-artifacts" \
  --query "Stacks[0].Outputs[?OutputKey=='ArtifactBucket'].OutputValue | [0]" --output text)
npm --prefix services ci && npm --prefix web ci
npm run package:web
sam build --template-file infra/template.yaml
node tools/package-frontend.mjs .aws-sam/build/FrontendFunction
sam deploy --template-file .aws-sam/build/template.yaml --stack-name "$stack" \
  --s3-bucket "$bucket" --s3-prefix "releases/$stage" --capabilities CAPABILITY_IAM \
  --parameter-overrides "Stage=$stage" "CertificateArn=$ACM_CERTIFICATE_ARN" "HostedZoneId=$HOSTED_ZONE_ID" \
  --confirm-changeset
assets=$(aws cloudformation describe-stacks --stack-name "$stack" \
  --query "Stacks[0].Outputs[?OutputKey=='AssetsBucketName'].OutputValue | [0]" --output text)
aws s3 sync web/dist/aulatraza/browser/ "s3://$assets/" --exclude '*.html' --exclude '*.map'
```

En la primera instalación confirmar el change set de plataforma tras revisarlo. Si la cuenta requiere un rol de plataforma explícito, añadir su `--role-arn` autorizado en ese paso. Para los cambios de plataforma posteriores utilizar una ventana sin sesiones CI activas y finalizar o eliminar los change sets privilegiados antes de reactivar CI.

**Vinculación OIDC.** El proveedor IAM compartido `token.actions.githubusercontent.com` debe existir en la cuenta y aceptar `sts.amazonaws.com`. La utilidad de sólo lectura comprueba el repositorio, el subject clásico o inmutable informado por GitHub, la política de rama exacta del environment, los dos stacks de la cuenta y sus recursos físicos. El resultado sirve para revisar qué ARN recibe cada permiso. Las ramas son `development`, `testing` y `main` para los environments `development`, `testing` y `production`. El operador puede crear el change set siguiente y leerlo antes de ejecutarlo.

```bash
parameters=$(mktemp)
node infra/bootstrap/inputs.mjs "$stage" "$AWS_REGION" > "$parameters"
aws cloudformation create-change-set --stack-name "$stack-oidc" --change-set-name initial-ci \
  --change-set-type CREATE --template-body file://infra/bootstrap/oidc.yaml \
  --capabilities CAPABILITY_IAM --parameters "file://$parameters"
aws cloudformation wait change-set-create-complete --stack-name "$stack-oidc" --change-set-name initial-ci
aws cloudformation describe-change-set --stack-name "$stack-oidc" --change-set-name initial-ci
aws cloudformation execute-change-set --stack-name "$stack-oidc" --change-set-name initial-ci
aws cloudformation wait stack-create-complete --stack-name "$stack-oidc"
aws cloudformation describe-stacks --stack-name "$stack-oidc" --query 'Stacks[0].Outputs'
```

Configurar en el GitHub Environment `AWS_DEPLOY_ROLE_ARN` con el output `DeployRoleArn`, `CLOUDFORMATION_ROLE_ARN` con `CloudFormationRoleArn`, `SAM_ARTIFACT_BUCKET` con el bucket de paquetes, y los valores `AWS_REGION`, `ACM_CERTIFICATE_ARN` y `HOSTED_ZONE_ID`. Cuando el ambiente esté preparado, el workflow necesita tanto el interruptor global de repositorio `ENABLE_AWS_DEPLOY=true` como el específico `ENABLE_AWS_DEPLOY_DEVELOPMENT`, `ENABLE_AWS_DEPLOY_TESTING` o `ENABLE_AWS_DEPLOY_PRODUCTION` en `true`. El primer recorrido automático debe verificar los permisos efectivos con una revisión de código real y los checks públicos del workflow.

**Alcance de los roles.** GitHub puede leer el stack exacto, preparar change sets de SAM usando sólo el rol de ejecución indicado y pasarlo únicamente a CloudFormation. Publica objetos de navegador en el bucket de assets y paquetes bajo `releases/<ambiente>/` en su bucket independiente. No necesita consultar participantes ni PDFs. El rol CloudFormation puede actualizar código y configuración de las seis funciones físicas e identificar sus paquetes. Resuelve los ARN de los seis roles existentes mediante `iam:GetRole`. La creación de recursos, la administración o delegación de roles y el acceso directo a los datos de negocio quedan fuera de este rol. Quien entrega código puede ejercer los permisos de aplicación de esas funciones a través del código publicado. Las reglas de las ramas y environments siguen siendo parte del control de acceso.

Los cambios que crean o reemplazan recursos, cambian permisos, DNS, distribución, proveedores de identidad o el rol de una Lambda pasan por la identidad de plataforma. API Gateway, Cognito y CloudFront generan identificadores después del alta. Autorizar su creación y posterior edición global para que CI aprovisionara la primera instalación ampliaría el acceso a otros proyectos de la cuenta. Tras reemplazar recursos, regenerar los parámetros y actualizar el stack OIDC con un change set `UPDATE`. CloudFormation conserva el rol de servicio asociado al stack. Reservar los nombres `samcli-deploy*` para ejecuciones ordinarias mientras CI tenga acceso y no dejar un change set privilegiado ejecutable en ese espacio. [Rol de servicio de CloudFormation](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-servicerole.html) · [Acciones y condiciones IAM de CloudFormation](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awscloudformation.html) · [Actualización de funciones en CloudFormation](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-lambda-function.html).
