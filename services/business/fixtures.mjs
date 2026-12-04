// In-process test fixtures. Lambda handlers always use the DynamoDB and S3 adapters.
import { ApiError, key } from './model.mjs';

export class MemoryStore {
  #rows = new Map();
  constructor(rows = []) { rows.forEach(row => this.seed(row)); }
  #index({ pk, sk }) { return JSON.stringify([pk, sk]); }
  seed(row) { this.#rows.set(this.#index(row), structuredClone(row)); }
  async get(k) { return structuredClone(this.#rows.get(this.#index(k))); }
  async list({ pk, prefix, after, limit }) {
    const found = [...this.#rows.values()].filter(row => row.pk === pk && row.sk.startsWith(prefix) && (!after || row.sk > after.sk));
    found.sort((a,b) => a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0);
    const rows = found.slice(0, limit);
    return { rows: structuredClone(rows), last: found.length > limit ? key(pk, rows.at(-1).sk) : undefined };
  }
  async write(actions) {
    for (const action of actions) {
      const old = this.#rows.get(this.#index(action.put ?? action.check));
      if ((action.exists && !old) || (action.absent && old) ||
        Object.entries(action.equals ?? {}).some(([field,value]) => old?.[field] !== value) ||
        Object.entries(action.contains ?? {}).some(([field,value]) => !old?.[field]?.includes(value))) {
        throw new ApiError(409, 'Conflicto de transacción.');
      }
    }
    actions.forEach(action => { if (action.put) this.seed(action.put); });
  }
}

export class MemoryFiles {
  async upload(spec) { return { url: 'https://example.invalid/staging', fields: { key: spec.path } }; }
  async archive(_spec, sourceVersion) { return 'test-' + sourceVersion; }
  async download(_key, version) { return 'https://example.invalid/download/' + encodeURIComponent(version); }
}
