import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {deployEnabled,stageForBranch,validateEnvironments} from './check-config.mjs';
const baseline=JSON.parse(await readFile(new URL('../infra/environments.json',import.meta.url),'utf8'));
test('deployment requires an explicit repository switch and the matching branch switch', () => {
 const devAndTest = { ENABLE_AWS_DEPLOY: 'true', ENABLE_AWS_DEPLOY_DEVELOPMENT: 'true', ENABLE_AWS_DEPLOY_TESTING: 'true' };
 assert.equal(deployEnabled('development', devAndTest), true);
 assert.equal(deployEnabled('testing', devAndTest), true);
 assert.equal(deployEnabled('main', devAndTest), false);
 assert.equal(deployEnabled('main', { ...devAndTest, ENABLE_AWS_DEPLOY_PRODUCTION: 'TRUE' }), false);
 assert.equal(deployEnabled('main', { ENABLE_AWS_DEPLOY_PRODUCTION: 'true' }), false);
 assert.equal(deployEnabled('main', { ...devAndTest, ENABLE_AWS_DEPLOY_PRODUCTION: 'true' }), true);
 assert.throws(() => deployEnabled('feature/change', devAndTest));
});
test('only environment branches map to deployment stages',()=>{
 assert.equal(stageForBranch('main'),'production');assert.equal(stageForBranch('testing'),'testing');assert.equal(stageForBranch('development'),'development');
 for(const ref of ['feature/example','production','refs/tags/testing',''])assert.throws(()=>stageForBranch(ref));
 assert.equal(validateEnvironments(baseline),baseline);
});
test('a wrong lane or a shared stack is rejected',()=>{
 const wrong=structuredClone(baseline);wrong.production.branch='development';assert.throws(()=>validateEnvironments(wrong));
 const shared=structuredClone(baseline);shared.testing.stackName=shared.development.stackName;assert.throws(()=>validateEnvironments(shared));
});
