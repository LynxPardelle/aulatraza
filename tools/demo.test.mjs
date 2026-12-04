import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createLocalServer } from '../services/local-server.mjs';
import { createDemo } from './demo.mjs';

test('HTTP demo runs the training workflow with versioned bytes, only on loopback', async t => {
  const server = createLocalServer(createDemo());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const org = '/api/orgs/demo', group = org + '/groups/primero';
  const headers = { authorization: 'Bearer aulatraza-local-demo', 'content-type': 'application/json' };
  const post = async (path, data, idem) => parse(await fetch(base + path, { method: 'POST',
    headers: { ...headers, ...(idem && { 'Idempotency-Key': idem }) }, body: JSON.stringify(data) }));
  async function parse(response) {
    const contents = await response.json();
    assert.equal(response.status, 200, JSON.stringify(contents));
    return contents;
  }
  assert.equal((await fetch(base + '/runtime-config.json', {headers: {origin:'https://remote.example'}})).status, 403);
  assert.equal((await parse(await fetch(base + '/runtime-config.json'))).orgId, 'demo');
  assert.equal((await fetch(base + org + '/courses')).status, 401);
  assert.equal((await fetch(base + '/api/orgs/other/courses', {headers})).status, 403);
  await post(org + '/courses', {id:'curso', title:'Curso piloto', expectedRevision:0, validityDays:5});
  await post(org + '/groups', {id:'primero', name:'Piloto local'});
  await post(group + '/participants', {id:'persona', name:'Persona ficticia'});
  const doc = Buffer.from('%PDF-1.7\nEjemplo ficticio\n%%EOF');
  const ticket = await post(group + '/uploads', {size:doc.length, contentType:'application/pdf', sha256:createHash('sha256').update(doc).digest('base64')});
  const form = new FormData();
  form.append('file', new Blob([doc], {type:'application/pdf'}), 'fixture.pdf');
  const upload = await fetch(base + ticket.url, {method:'POST',body:form});
  assert.equal(upload.status,204);
  const data = {id:'expediente', expectedRevision:0, participantId:'persona', courseId:'curso', courseRevision:1,
    completedOn:'2026-12-01', uploadId:ticket.uploadId, sourceVersionId:upload.headers.get('x-amz-version-id')};
  const confirmation = await post(group + '/evidence', data, 'carga');
  assert.deepEqual(await post(group + '/evidence', data, 'carga'), confirmation);
  const evidence = group + '/evidence/expediente';
  await post(evidence + '/review', {decision:'accepted', expectedRevision:1, reason:'Comprobado'}, 'revision');
  const get = path => fetch(base + path, {headers}).then(parse);
  const report = await get(group + '/report?onDate=2026-12-06');
  assert.equal(report.items[0].validityStatus,'current');
  assert.equal((await get(group + '/report?onDate=2026-12-07')).items[0].validityStatus,'expired');
  const download = await get(evidence + '/download?revision=1');
  assert.deepEqual(Buffer.from(await (await fetch(base + download.url)).arrayBuffer()),doc);
});
