import { buildHandler } from '../business/http.mjs';
import { dynamoStore } from '../business/dynamo.mjs';
import { s3Files } from '../business/files.mjs';

export const handler = buildHandler('evidence', {
  store: dynamoStore(process.env.TABLE_NAME),
  files: s3Files(process.env.EVIDENCE_BUCKET)
});
