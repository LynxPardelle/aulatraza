import test from 'node:test';
import assert from 'node:assert/strict';
import { parameters } from '../infra/bootstrap/inputs.mjs';

function fixture() {
  const account='111122223333', region='us-east-1', stage='testing', product='aulatraza-testing';
  const stack = name => ({StackName:name,StackId:'arn:aws:cloudformation:'+region+':'+account+':stack/'+name+'/0000-1234',
    StackStatus:'CREATE_COMPLETE',Parameters:[{ParameterKey:'Stage',ParameterValue:stage},{ParameterKey:'HostedZoneId',ParameterValue:'ZEXAMPLE'}]});
  const resources=['HealthFunction','CoursesFunction','GroupsFunction','EvidenceFunction','ReportsFunction','FrontendFunction'].map(logical =>
    ({LogicalResourceId:logical,ResourceType:'AWS::Lambda::Function',PhysicalResourceId:product+'-'+logical}));
  const roles=['HealthRole','CoursesFunctionRole','GroupsFunctionRole','EvidenceFunctionRole','ReportsFunctionRole','FrontendFunctionRole']
    .map(logical => ({LogicalResourceId:logical,ResourceType:'AWS::IAM::Role',PhysicalResourceId:product+'-'+logical}));
  resources.push(...roles);
  const roleArns=Object.fromEntries(roles.map(r=>[r.PhysicalResourceId,'arn:aws:iam::'+account+':role/'+r.PhysicalResourceId]));
  resources.push({LogicalResourceId:'AssetsBucket',ResourceType:'AWS::S3::Bucket',PhysicalResourceId:'fake-assets'},
    {LogicalResourceId:'EvidenceBucket',ResourceType:'AWS::S3::Bucket',PhysicalResourceId:'fake-private'});
  return {stage,account,region,app:{...stack(product),Outputs:[{OutputKey:'AssetsBucketName',OutputValue:'fake-assets'}]},
    storage:{...stack(product+'-artifacts'),Outputs:[{OutputKey:'ArtifactBucket',OutputValue:'fake-releases'}]},resources,roleArns,
    repo:{full_name:'LynxPardelle/aulatraza',id:222,owner:{id:111}},oidc:{use_default:true,use_immutable_subject:true,sub_claim_prefix:'repo:LynxPardelle@111/aulatraza@222'},
    env:{deployment_branch_policy:{custom_branch_policies:true}},policies:{total_count:1,branch_policies:[{name:'testing',type:'branch'}]},
    provider:{Url:'token.actions.githubusercontent.com',ClientIDList:['sts.amazonaws.com']}};
}

test('OIDC inputs bind to exact resources, immutable repository and branch by environment', () => {
  const result = Object.fromEntries(parameters(fixture()).map(row => [row.ParameterKey,row.ParameterValue]));
  assert.equal(result.FunctionArns.split(',').length,6);
  assert.doesNotMatch(result.FunctionArns,/\*/);
  assert.equal(result.GitHubSubjectPrefix,'repo:LynxPardelle@111/aulatraza@222');
  assert.equal(result.SiteZoneId,'ZEXAMPLE');
  assert.equal(result.RuntimeRoleArns.split(',').length,6);
  for (const modify of [
    f => {f.policies.branch_policies[0].type='tag';}, f => {f.policies.total_count=2;},
    f => {f.stage='production';}, f => {f.oidc.sub_claim_prefix='repo:LynxPardelle/aulatraza';},
    f => {f.resources.shift();}, f => {f.app.Outputs[0].OutputValue='fake-private';},
    f => {f.app.Parameters[1].ParameterValue='*';}, f => {f.roleArns['aulatraza-testing-HealthRole']='arn:aws:iam::111122223333:role/*';}
  ]) {
    const f=fixture(); modify(f);
    assert.throws(() => parameters(f));
  }
});
