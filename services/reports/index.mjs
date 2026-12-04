import { buildHandler } from '../business/http.mjs';
import { dynamoStore } from '../business/dynamo.mjs';

export const handler = buildHandler('reports', {
  store: dynamoStore(process.env.TABLE_NAME)
});
