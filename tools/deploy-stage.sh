#!/usr/bin/env bash
set -euo pipefail

# Invoked by the gated deploy job, from the repository root.
stage=${DEPLOY_STAGE:?}
current=$(git ls-remote --exit-code origin "refs/heads/${GITHUB_REF_NAME:?}" | cut -f1)
if [[ "$current" != "${GITHUB_SHA:?}" ]]; then
  echo "La rama ya tiene otra revisión. Se omite este despliegue."
  exit 0
fi
stack=$(node -p "require('./infra/environments.json')[process.env.DEPLOY_STAGE].stackName")
assets_dir=web/dist/aulatraza/browser
output() {
  aws cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
upload_assets() {
  # Keep hashed files from earlier revisions for clients refreshing mid-session.
  aws s3 sync "$assets_dir/" "s3://$1/" --exclude '*.html' --exclude '*.map' --only-show-errors
}

existing_bucket=$(output AssetsBucketName)
if [[ "$existing_bucket" = None || -z "$existing_bucket" ]]; then
  echo "La primera instalación revisada debe crear el bucket de assets antes de la entrega por OIDC." >&2
  exit 1
fi
upload_assets "$existing_bucket"

(
  cd infra
  sam build --config-env "$stage"
  # SAM sends an empty tag set unless --tags is explicit. Keep each pair in one argument.
  tag_lines=$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].Tags' --output json |
    node --input-type=module -e '
      import {readFileSync} from "node:fs";
      for (const {Key, Value = ""} of JSON.parse(readFileSync(0, "utf8")) ?? []) {
        // A leading space selects SAM’s quoted-pair parser when the data itself contains "=".
        const prefix = Key.includes("=") || Value.includes("=") ? " " : "";
        console.log(prefix + JSON.stringify(Key) + "=" + JSON.stringify(Value));
      }')
  tag_args=()
  if [[ -n "$tag_lines" ]]; then
    mapfile -t pairs <<< "$tag_lines"
    tag_args=(--tags "${pairs[@]}")
  fi
  sam deploy --config-env "$stage" --config-file ../../samconfig.toml \
    --template-file .aws-sam/build/template.yaml --no-confirm-changeset --no-fail-on-empty-changeset \
    --s3-bucket "${SAM_ARTIFACT_BUCKET:?}" --s3-prefix "releases/$stage" --role-arn "${CLOUDFORMATION_ROLE_ARN:?}" \
    "${tag_args[@]}" \
    --parameter-overrides "Stage=$stage" "CertificateArn=${ACM_CERTIFICATE_ARN:?}" "HostedZoneId=${HOSTED_ZONE_ID:?}"
)
origin=$(output FrontendUrl)
curl --retry 6 --retry-all-errors --fail --silent --show-error "$origin/" | grep 'ng-server-context=' >/dev/null
curl --fail --silent --show-error "$origin/runtime-config.json" | node --input-type=module -e \
  "let text='';for await (const part of process.stdin) text+=part;const c=JSON.parse(text);if(!c.cognitoDomain||!c.clientId)process.exit(1);"
curl --fail --silent --show-error "$origin/api/health" | node --input-type=module -e \
  "let text='';for await (const part of process.stdin) text+=part;const h=JSON.parse(text);if(h.status!=='ok'||h.stage!==process.env.DEPLOY_STAGE)process.exit(1);"
script=$(find "$assets_dir" -maxdepth 1 -name 'main-*.js' -printf '%f\n')
test -n "$script"
curl --fail --silent --show-error "$origin/$script" --output /dev/null
test "$(curl --silent --output /dev/null --write-out '%{http_code}' "$origin/api/orgs/smoke/courses")" = 401
