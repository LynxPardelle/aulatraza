import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ApiError } from './model.mjs';
import { setTimeout as delay } from 'node:timers/promises';

function condition(action) {
  if (action.absent) return { ConditionExpression: 'attribute_not_exists(pk)' };
  const names = {}, values = {}, clauses = [];
  if (action.exists) clauses.push('attribute_exists(pk)');
  for (const [field, value] of Object.entries(action.equals ?? {})) {
    const n = clauses.length;
    names['#f' + n] = field;
    values[':v' + n] = value;
    clauses.push('#f' + n + ' = :v' + n);
  }
  for (const [field, value] of Object.entries(action.contains ?? {})) {
    const n = clauses.length;
    names['#f' + n] = field;
    values[':v' + n] = value;
    clauses.push('contains(#f' + n + ', :v' + n + ')');
  }
  return { ConditionExpression: clauses.join(' AND '),
    ...(Object.keys(names).length && { ExpressionAttributeNames: names, ExpressionAttributeValues: values }) };
}

export function dynamoStore(TableName, db = DynamoDBDocumentClient.from(new DynamoDBClient({}))) {
  return {
    async get(Key) {
      return (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item;
    },
    async list({ pk, prefix, after, limit }) {
      const result = await db.send(new QueryCommand({ TableName, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix }, ExclusiveStartKey: after, Limit: limit, ConsistentRead: true }));
      return { rows: result.Items ?? [], last: result.LastEvaluatedKey };
    },
    async write(actions) {
      const TransactItems = actions.map(action => action.put
        ? { Put: { TableName, Item: action.put, ...condition(action) } }
        : { ConditionCheck: { TableName, Key: action.check, ...condition(action) } });
      const command = new TransactWriteCommand({ TransactItems });
      for (let attempt = 0; ; attempt++) {
        try { await db.send(command); return; }
        catch (error) {
          if (error.name !== 'TransactionCanceledException') throw error;
          const reasons = error.CancellationReasons ?? [];
          if (reasons.some(reason => reason.Code === 'ConditionalCheckFailed')) {
            throw new ApiError(409, 'Los permisos o los datos cambiaron. Vuelve a consultar.');
          }
          if (!reasons.some(reason => reason.Code === 'TransactionConflict')) throw error;
          if (attempt === 3) throw new ApiError(409, 'Conflicto temporal. Repite el comando con la misma clave.');
          await delay((2 ** attempt + Math.random()) * 40);
        }
      }
    }
  };
}
