import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { s3Files } from './files.mjs';
import { dynamoStore } from './dynamo.mjs';

const pdf = Buffer.from('%PDF-1.7\nprueba ficticia\n%%EOF');
const sha256 = createHash('sha256').update(pdf).digest('base64');
const spec = { path:'staging/demo/g/sub/upload.pdf', contentType:'application/pdf', sha256, size:pdf.length };
const archived = 'evidence/demo/g/entry/upload/hash.pdf';

test('presigned S3 form binds key, MIME, checksum and upload size without calling AWS', async () => {
  const client = new S3Client({ region: 'us-east-1', credentials: {accessKeyId:'EXAMPLE', secretAccessKey:'fictional'} });
  const {fields} = await s3Files('fictional-demo-bucket',client).upload(spec);
  const policy = JSON.parse(Buffer.from(fields.Policy,'base64').toString());
  for (const [key,value] of Object.entries({key:spec.path,'Content-Type':spec.contentType,'x-amz-checksum-sha256':sha256})) {
    assert.equal(fields[key],value);
    assert.ok(policy.conditions.some(rule => rule[key] === value));
  }
  assert.ok(policy.conditions.some(rule => Array.isArray(rule) && rule.join(':') === 'content-length-range:'+pdf.length+':'+pdf.length));
});

test('archives a validated specific version and reuses an identical concurrent copy', async () => {
  const seen = [];
  let archivedInput;
  const fake = { async send(command) {
    seen.push(command.constructor.name);
    if (command.constructor.name === 'GetObjectCommand') {
      assert.equal(command.input.VersionId,'source');
      return { ContentLength: pdf.length, ContentType:'application/pdf', VersionId:'source', Body:{transformToByteArray:async () => pdf} };
    }
    if (command.constructor.name === 'PutObjectCommand') {
      assert.equal(command.input.IfNoneMatch,'*');
      assert.equal(command.input.Key,archived);
      assert.deepEqual(command.input.Body,pdf);
      if (archivedInput) throw Object.assign(new Error(),{$metadata:{httpStatusCode:412}});
      archivedInput=command.input;
      return {VersionId:'archived-v1'};
    }
    return {Metadata:archivedInput.Metadata,ContentLength:pdf.length,VersionId:'archived-v1'};
  }};
  const files = s3Files('bucket',fake);
  assert.equal(await files.archive(spec,'source',archived),'archived-v1');
  assert.equal(await files.archive(spec,'source',archived),'archived-v1');
  assert.equal(seen.at(-1),'HeadObjectCommand');
});

test('rejects mismatched checksum, size, invalid PDF and wrong S3 source version before archiving', async () => {
  for (const patch of [{ bytes:Buffer.alloc(pdf.length) }, {version:'other'}, {size:pdf.length+1},{checksum:'invalid'}]) {
    const buffer = patch.bytes ?? pdf;
    const fake = { async send(command) {
      assert.equal(command.constructor.name,'GetObjectCommand');
      return {ContentLength:patch.size ?? pdf.length,ContentType:'application/pdf',VersionId:patch.version ?? 'source',Body:{transformToByteArray:async () => buffer}};
    }};
    await assert.rejects(s3Files('bucket',fake).archive({...spec,sha256:patch.checksum ?? createHash('sha256').update(buffer).digest('base64')},'source',archived),{status:400});
  }
});

test('DynamoDB persists compare-and-set and permission guards in one transaction', async () => {
  let request;
  const store = dynamoStore('fictional-table', { async send(command) { request = command.input; } });
  await store.write([
    {check:{pk:'ORG#demo',sk:'MEMBER#sub'},equals:{active:true,role:'instructor'}},
    {check:{pk:'ORG#demo',sk:'GROUP#g'},exists:true,contains:{instructorSubs:'sub'}},
    {put:{pk:'P',sk:'current',revision:2},equals:{revision:1}},
    {put:{pk:'P',sk:'history'},absent:true}
  ]);
  const [membership,group,current,newItem] = request.TransactItems;
  assert.deepEqual(membership.ConditionCheck.ExpressionAttributeValues,{':v0':true,':v1':'instructor'});
  assert.match(group.ConditionCheck.ConditionExpression,/contains/);
  assert.deepEqual(current.Put.ExpressionAttributeValues,{':v0':1});
  assert.equal(newItem.Put.ConditionExpression,'attribute_not_exists(pk)');
  assert.ok(request.TransactItems.every(item => Object.values(item)[0].TableName === 'fictional-table'));
});
