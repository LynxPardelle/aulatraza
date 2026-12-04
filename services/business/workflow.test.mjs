import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { buildHandler } from './http.mjs';
import { MemoryStore, MemoryFiles } from './fixtures.mjs';

const base = '/api/orgs/{orgId}';
const group = base + '/groups/{groupId}';
const evidence = group + '/evidence/{evidenceId}';
const orgId = 'demo';
const groupId = 'group-a';
const course = { id: 'heights', title: 'Alturas', description: '', validityDays: 30, expectedRevision: 0 };
const team = { id: groupId, name: 'Grupo A', instructorSubs: ['trainer'], reviewerSubs: ['reviewer'] };
const upload = { contentType: 'application/pdf', size: 50, sha256: createHash('sha256').update('fixture').digest('base64') };
const entry = { id: 'entry', expectedRevision: 0, participantId: 'learner', courseId: course.id, courseRevision: 1, completedOn: '2028-02-29', sourceVersionId: 'source-v1' };
const edit = { expectedRevision: 1, decision: 'accepted', reason: 'Registro comprobado' };
function fixture() {
  const store = new MemoryStore(['coordinator', 'trainer', 'reviewer'].map((sub, i) => ({
    pk: 'ORG#demo', sk: 'MEMBER#' + sub, active: true, role: ['coordinator','instructor','reviewer'][i]
  })));
  const deps = { store, files: new MemoryFiles(), now: () => new Date('2028-03-30T00:00:00Z') };
  const ops = Object.fromEntries(['courses','groups','evidence','reports'].map(service => [service,buildHandler(service, deps)]));
  async function call(service, method, path, body, options = {}) {
    const { params, query, sub = 'coordinator', token_use = 'access', idem = service === 'evidence' ? 'retry-key' : undefined } = options;
    const result = await ops[service]({ routeKey: method + ' ' + path, requestContext: { authorizer: { jwt: { claims: { sub, token_use } } } },
      pathParameters: { orgId, groupId, evidenceId: 'entry', ...params }, queryStringParameters: query,
      headers: { 'Idempotency-Key': idem }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { code: result.statusCode, data: JSON.parse(result.body) };
  }
  async function ok(...args) {
    const result = await call(...args);
    assert.equal(result.code, 200, JSON.stringify(result));
    return result.data;
  }
  async function prepare() {
    await ok('courses', 'POST', base + '/courses', course);
    await ok('groups', 'POST', base + '/groups', team);
    await ok('groups', 'POST', group + '/participants', { id: 'learner', name: 'Participante ficticio' });
    const { uploadId } = await ok('evidence', 'POST', group + '/uploads', upload, { sub: 'trainer' });
    return { ...entry, uploadId };
  }
  return { store, call, ok, prepare };
}

test('denies ID tokens, missing identity, inactive and cross-tenant membership', async () => {
  const f = fixture();
  for (const options of [{ token_use: 'id' }, { sub: '' }]) {
    assert.equal((await f.call('courses','GET',base + '/courses',undefined,options)).code, 401);
  }
  for (const options of [{ params: { orgId: 'other' } }, { sub: 'unknown' }]) {
    assert.equal((await f.call('courses','GET',base + '/courses',undefined,options)).code, 403);
  }
  f.store.seed({ pk:'ORG#demo', sk:'MEMBER#trainer', active:false, role:'instructor' });
  assert.equal((await f.call('courses','GET',base + '/courses',undefined,{ sub:'trainer' })).code,403);
});

test('group directory, enrollment, commands and page cursors respect assignment', async () => {
  const f = fixture();
  await f.prepare();
  await f.ok('groups','POST',base + '/groups',{id:'other',name:'Otro grupo'});
  const mine = await f.ok('groups','GET',base + '/groups',undefined,{ sub:'trainer' });
  assert.deepEqual(mine.items,[{id:groupId,name:'Grupo A'}]);
  const first = await f.ok('groups','GET',base + '/groups',undefined,{query:{limit:'1'}});
  assert.equal(first.items.length,1);
  const last = await f.ok('groups','GET',base + '/groups',undefined,{query:{cursor:first.nextCursor}});
  assert.equal(last.items[0].id,'other');
  assert.equal((await f.call('groups','GET',base + '/groups',undefined,{sub:'trainer',query:{cursor:first.nextCursor}})).code,400);
  for (const [service,method,path,body] of [
    ['groups','GET',group + '/participants'], ['reports','GET',group + '/report'], ['evidence','POST',group + '/uploads',upload],
    ['evidence','GET',evidence + '/download']
  ]) assert.equal((await f.call(service,method,path,body,{sub:'trainer',params:{groupId:'other'}})).code,403);
  assert.equal((await f.call('groups','POST',group + '/participants',{id:'p',name:'P'},{sub:'trainer'})).code,403);
});

test('parallel confirmation and review are idempotent; historical decision retains the exact PDF', async () => {
  const f = fixture();
  const command = await f.prepare();
  const submit = body => f.ok('evidence','POST',group + '/evidence',body,{sub:'trainer'});
  const [a,b] = await Promise.all([submit(command),submit(command)]);
  assert.deepEqual(a,b);
  assert.equal(a.revision,1);
  assert.equal((await f.call('evidence','POST',group + '/evidence',{...command,completedOn:'2028-03-01'},{sub:'trainer'})).code,409);
  assert.equal((await f.call('evidence','POST',evidence + '/review',edit,{sub:'trainer'})).code,403);
  const inspect = revision => f.ok('evidence','GET',evidence + '/download',undefined,{sub:'reviewer',query:{revision}});
  const priorDownload = await inspect(1);
  const decide = () => f.ok('evidence','POST',evidence + '/review',edit,{sub:'reviewer'});
  const [first,repeat] = await Promise.all([decide(),decide()]);
  assert.deepEqual(first,repeat);
  assert.deepEqual(await inspect(2),priorDownload);
  await f.ok('courses','POST',base + '/courses',{...course,expectedRevision:1,validityDays:1});
  const report = async date => (await f.ok('reports','GET',group + '/report',undefined,{query:{onDate:date}})).items;
  let [row] = await report('2028-03-30');
  assert.equal(row.validityStatus,'current');
  assert.equal(row.validUntil,'2028-03-30');
  assert.equal(row.reviewedBy,'reviewer');
  assert.equal(row.courseRevision,1);
  assert.equal(row.reviewReason,edit.reason);
  assert.equal(row.archiveKey,undefined);
  assert.equal((await report('2028-03-31'))[0].validityStatus,'expired');
  assert.equal((await report('2028-02-28'))[0].validityStatus,'pending');
  const revoked = await f.ok('evidence','POST',evidence + '/review',{expectedRevision:2,decision:'revoked',reason:'Corrección'},{sub:'reviewer',idem:'revoke'});
  assert.equal(revoked.evidenceVersion,a.evidenceVersion);
  assert.equal((await report('2028-03-30'))[0].validityStatus,'revoked');
  const second = await f.ok('evidence','POST',group + '/uploads',upload,{sub:'trainer'});
  const next = await f.ok('evidence','POST',group + '/evidence',{...command,expectedRevision:3,uploadId:second.uploadId,sourceVersionId:'source-v2'},{sub:'trainer',idem:'replace'});
  assert.notEqual(next.evidenceVersion,a.evidenceVersion);
  assert.equal(next.reviewStatus,'pending');
  assert.deepEqual(await inspect(2),priorDownload);
  assert.notDeepEqual(await inspect(4),priorDownload);
  const trail = await f.ok('evidence','GET',evidence + '/history',undefined,{sub:'reviewer'});
  assert.deepEqual(trail.items.map(r => r.reviewStatus), ['pending','accepted','revoked','pending']);
  assert.equal(trail.items[1].reviewReason,edit.reason);
  assert.equal(trail.items[1].evidenceVersion,a.evidenceVersion);
  [row] = await report('2028-03-30');
  assert.equal(row.validityStatus,null);
  assert.equal(row.reviewReason,null);
  assert.equal((await f.call('evidence','POST',evidence + '/review',edit,{sub:'reviewer',idem:'stale'})).code,409);
});

test('identity changes between reads and commit invalidate the transaction', async () => {
  const f = fixture();
  const body = await f.prepare();
  const write = f.store.write.bind(f.store);
  f.store.write = actions => {
    f.store.seed({pk:'ORG#demo',sk:'MEMBER#trainer',active:false,role:'instructor'});
    return write(actions);
  };
  assert.equal((await f.call('evidence','POST',group + '/evidence',body,{sub:'trainer'})).code,409);
  assert.equal((await f.ok('reports','GET',group + '/report')).items.length,0);
});

test('catalog commands return their original receipt and reject a conflicting retry', async () => {
  const f = fixture();
  const first = await f.ok('courses','POST',base + '/courses',course);
  await f.ok('courses','POST',base + '/courses',{...course,expectedRevision:1,title:'Nueva revisión'});
  assert.deepEqual(await f.ok('courses','POST',base + '/courses',course),first);
  assert.equal((await f.call('courses','POST',base + '/courses',{...course,title:'Revisión en conflicto'})).code,409);
  const created = await f.ok('groups','POST',base + '/groups',team);
  assert.deepEqual(await f.ok('groups','POST',base + '/groups',team),created);
});

test('a staged version belongs to the submitting actor and enrollment; filtered report includes only matching records', async () => {
  const f = fixture();
  const command = await f.prepare();
  assert.equal((await f.call('evidence','POST',group + '/evidence',command)).code,403);
  assert.equal((await f.call('evidence','POST',group + '/evidence',{...command,participantId:'missing'},{sub:'trainer'})).code,404);
  await f.ok('evidence','POST',group + '/evidence',command,{sub:'trainer'});
  const filtered = await f.ok('reports','GET',group + '/report',undefined,{query:{participantId:'someone-else'}});
  assert.deepEqual(filtered.items,[]);
  const retained = await f.ok('reports','GET',group + '/report',undefined,{query:{courseId:course.id,participantId:'learner'}});
  assert.equal(retained.items.length,1);
  const rejected = await f.ok('evidence','POST',evidence + '/review',{...edit,decision:'rejected'},{sub:'reviewer'});
  assert.equal(rejected.reviewStatus,'rejected');
  assert.equal((await f.ok('reports','GET',group + '/report')).items[0].validityStatus,null);
});
