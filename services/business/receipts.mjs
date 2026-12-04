import { digest, key, orgKey, putNew, requireThat } from './model.mjs';

async function replay(store, proof) {
  const row = await store.get(proof.key);
  if (!row) return null;
  requireThat(row.hash === proof.hash, 409, 'La clave de reintento ya corresponde a otra operación.');
  return row.result;
}

export function saveReceipt(proof, result) {
  return putNew({ ...proof.key, hash: proof.hash, result });
}

export async function runOnce(ctx, command, execute, naturalKey) {
  const token = ctx.headers['idempotency-key'] ?? naturalKey;
  requireThat(typeof token === 'string' && token.length > 0 && token.length <= 128, 400, 'Se requiere Idempotency-Key.');
  const proof = {
    key: key(orgKey(ctx.org), ['IDEMP', ctx.sub, ctx.operation, digest(token)].join('#')),
    hash: digest(JSON.stringify([ctx.groupId, command]))
  };
  const prior = await replay(ctx.store, proof);
  if (prior) return prior;
  try { return await execute(proof); }
  catch (error) {
    // A concurrent command may have committed since the initial read.
    if (error.status === 409) {
      const completed = await replay(ctx.store, proof);
      if (completed) return completed;
    }
    throw error;
  }
}

export async function writeCatalog(ctx, intent, result, actions) {
  const token = digest(JSON.stringify([ctx.groupId, result.id, result.revision]));
  return runOnce(ctx, intent, async proof => {
    await ctx.store.write([...actions, saveReceipt(proof,result)]);
    return result;
  }, token);
}
