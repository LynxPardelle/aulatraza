import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const repository = 'LynxPardelle/aulatraza';
const branches = { development: 'development', testing: 'testing', production: 'main' };
const functions = ['HealthFunction','CoursesFunction','GroupsFunction','EvidenceFunction','ReportsFunction','FrontendFunction'];
const runtimeRoles = ['HealthRole','CoursesFunctionRole','GroupsFunctionRole','EvidenceFunctionRole','ReportsFunctionRole','FrontendFunctionRole'];
const output = (stack, name) => stack.Outputs?.find(field => field.OutputKey === name)?.OutputValue;
function check(condition, detail) { if (!condition) throw new Error(detail); }

// Pure validation is shared with the fixture test. Inputs are exclusively
// resource names/metadata, never environment variables, credentials or objects.
export function parameters({stage, region, account, app, storage, resources, roleArns, repo, oidc, env, policies, provider}) {
  check(Object.hasOwn(branches,stage), 'Ambiente desconocido.');
  check(/^[0-9]{12}$/.test(account) && /^[a-z]{2}-[a-z]+-[0-9]+$/.test(region), 'Cuenta/región inválida.');
  const appName = 'aulatraza-' + stage;
  for (const [stack,name] of [[app,appName],[storage,appName + '-artifacts']]) {
    check(stack.StackName === name && stack.StackId.startsWith('arn:aws:cloudformation:' + region + ':' + account + ':stack/' + name + '/') &&
      ['CREATE_COMPLETE','UPDATE_COMPLETE','UPDATE_ROLLBACK_COMPLETE'].includes(stack.StackStatus) &&
      stack.Parameters.some(p => p.ParameterKey === 'Stage' && p.ParameterValue === stage), 'Stack, cuenta, ambiente o estado inesperado: ' + name);
  }
  check(repo.full_name === repository && oidc.use_default === true, 'Verifica el repositorio y su configuración OIDC.');
  const classic = 'repo:' + repository;
  const immutable = 'repo:LynxPardelle@' + repo.owner.id + '/aulatraza@' + repo.id;
  const subject = oidc.sub_claim_prefix ?? (oidc.use_immutable_subject ? null : classic);
  check([classic,immutable].includes(subject) && (!oidc.use_immutable_subject || subject === immutable), 'Prefijo OIDC inesperado.');
  check(provider.Url?.replace(/^https:\/\//,'') === 'token.actions.githubusercontent.com' && provider.ClientIDList?.includes('sts.amazonaws.com'), 'Falta la confianza OIDC con audiencia STS.');
  check(env.deployment_branch_policy?.custom_branch_policies === true && policies.total_count === 1 &&
    policies.branch_policies[0]?.name === branches[stage] && policies.branch_policies[0]?.type === 'branch', 'El environment debe admitir únicamente su rama exacta.');
  const one = (logical,type) => {
    const found = resources.filter(item => item.LogicalResourceId === logical && item.ResourceType === type);
    check(found.length === 1 && found[0].PhysicalResourceId, 'Recurso no identificado: ' + logical);
    return found[0].PhysicalResourceId;
  };
  const functionArns = functions.map(logical => {
    const name = one(logical,'AWS::Lambda::Function');
    check(/^[A-Za-z0-9_-]{1,64}$/.test(name), 'Nombre Lambda no válido.');
    return 'arn:aws:lambda:' + region + ':' + account + ':function:' + name;
  });
  const runtimeArns = runtimeRoles.map(logical => {
    const name = one(logical,'AWS::IAM::Role');
    const arn = roleArns[name];
    check(typeof arn === 'string' && arn.startsWith('arn:aws:iam::'+account+':role/') && arn.split('/').at(-1) === name &&
      /^arn:aws:iam::[0-9]{12}:role\/[A-Za-z0-9+=,.@_/-]+$/.test(arn), 'ARN de rol de ejecución no válido.');
    return arn;
  });
  const assets = one('AssetsBucket','AWS::S3::Bucket');
  const artifacts = output(storage,'ArtifactBucket');
  const zone = app.Parameters.find(p => p.ParameterKey === 'HostedZoneId')?.ParameterValue;
  check(typeof zone === 'string' && /^Z[A-Z0-9]+$/.test(zone), 'La zona de la aplicación no es identificable.');
  check(output(app,'AssetsBucketName') === assets && typeof artifacts === 'string' && /^[a-z0-9.-]{3,63}$/.test(artifacts) &&
    assets !== artifacts && assets !== one('EvidenceBucket','AWS::S3::Bucket'), 'Los buckets deben ser independientes.');
  const entries = {Stage:stage,GitHubSubjectPrefix:subject,ApplicationStackId:app.StackId,
    FunctionArns:functionArns.join(','),RuntimeRoleArns:runtimeArns.join(','),ArtifactBucket:artifacts,AssetBucket:assets,SiteZoneId:zone};
  return Object.entries(entries).map(([ParameterKey,ParameterValue]) => ({ ParameterKey,ParameterValue }));
}

function inspect(stage,region) {
  check(Object.hasOwn(branches,stage), 'Uso: node infra/bootstrap/inputs.mjs <development|testing|production> <región>');
  const cli = (command,args) => JSON.parse(execFileSync(command,args,{encoding:'utf8',stdio:['ignore','pipe','inherit']}));
  const aws = (...args) => cli('aws',[...args,'--region',region,'--no-cli-pager','--output','json']);
  const gh = suffix => cli('gh',['api','repos/' + repository + suffix]);
  const account = aws('sts','get-caller-identity').Account;
  const appName = 'aulatraza-' + stage;
  const stack = name => aws('cloudformation','describe-stacks','--stack-name',name).Stacks[0];
  const resources = aws('cloudformation','list-stack-resources','--stack-name',appName).StackResourceSummaries;
  const roleArns = Object.fromEntries(resources.filter(r => r.ResourceType === 'AWS::IAM::Role' && runtimeRoles.includes(r.LogicalResourceId))
    .map(r => [r.PhysicalResourceId, aws('iam','get-role','--role-name',r.PhysicalResourceId,'--query','Role.Arn')]));
  const values = parameters({stage,region,account,app:stack(appName),storage:stack(appName+'-artifacts'),
    resources,roleArns,
    repo:gh(''),oidc:gh('/actions/oidc/customization/sub'),env:gh('/environments/'+stage),
    policies:gh('/environments/'+stage+'/deployment-branch-policies?per_page=100'),
    provider:aws('iam','get-open-id-connect-provider','--open-id-connect-provider-arn',
      'arn:aws:iam::'+account+':oidc-provider/token.actions.githubusercontent.com')});
  console.log(JSON.stringify(values,null,2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  inspect(process.argv[2],process.argv[3] ?? 'us-east-1');
}
