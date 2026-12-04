import { createHash } from 'node:crypto';
import { evaluateCourseEvidence } from '../domain/course-evidence.mjs';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireThat(condition, status, message) {
  if (!condition) throw new ApiError(status, message);
}

export function id(value) {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value), 400, 'Identificador no válido.');
  return value;
}

export function label(value, max = 180) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max, 400, 'Texto no válido.');
  return value.trim();
}

export function integer(value, min = 0, max = 999999) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max, 400, 'Número fuera de rango.');
  return value;
}

export function civil(value) {
  try { evaluateCourseEvidence({ id: 'date', revision: 1, validityDays: null }, null, value); }
  catch { throw new ApiError(400, 'Fecha civil no válida.'); }
  return value;
}

export const MAX_BYTES = 5 * 1024 * 1024;
export const orgKey = org => 'ORG#' + org;
export const groupKey = (org, group) => orgKey(org) + '#GROUP#' + group;
export const revisionKey = (org, course, revision) => ({
  pk: orgKey(org) + '#COURSE#' + course, sk: 'REV#' + revision
});
export const key = (pk, sk) => ({ pk, sk });
export const digest = value => createHash('sha256').update(value).digest('hex');
export const putNew = item => ({ put: item, absent: true });
export const putNext = (item, expected) => expected === 0 ? putNew(item) : { put: item, equals: { revision: expected } };
export const withoutKeys = ({ pk, sk, ...item }) => item;

export function groupAccess(member, group, sub) {
  if (member.role === 'coordinator') return true;
  const field = member.role === 'instructor' ? 'instructorSubs' : 'reviewerSubs';
  return Array.isArray(group[field]) && group[field].includes(sub);
}

export async function authorize(ctx, roles, needsGroup = false) {
  const { store, org, sub, groupId } = ctx;
  const memberKey = key(orgKey(org), 'MEMBER#' + sub);
  const member = await store.get(memberKey);
  requireThat(member?.active === true && roles.includes(member.role), 403, 'Sin permiso en la organización.');
  const guards = [{ check: memberKey, equals: { active: true, role: member.role } }];
  if (needsGroup) {
    const recordKey = key(orgKey(org), 'GROUP#' + groupId);
    const group = await store.get(recordKey);
    requireThat(group && groupAccess(member, group, sub), 403, 'Sin permiso en el grupo.');
    const guard = { check: recordKey, exists: true };
    if (member.role !== 'coordinator') {
      guard.contains = { [member.role === 'instructor' ? 'instructorSubs' : 'reviewerSubs']: sub };
    }
    guards.push(guard);
  }
  return { member, guards };
}

export const roles = ['coordinator', 'instructor', 'reviewer'];

export function page(query, pk, prefix) {
  const limit = query.limit === undefined ? 30 : integer(Number(query.limit), 1, 100);
  let after;
  if (query.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(query.cursor, 'base64url').toString());
      requireThat(parsed.pk === pk && typeof parsed.sk === 'string' && parsed.sk.startsWith(prefix) && parsed.sk.length <= 512, 400, 'Cursor no válido.');
      after = key(pk, parsed.sk);
    } catch { throw new ApiError(400, 'Cursor no válido.'); }
  }
  return { pk, prefix, after, limit };
}

export async function list(ctx, pk, prefix, map, allowed = () => true) {
  const { rows, last } = await ctx.store.list(page(ctx.query, pk, prefix));
  return {
    items: rows.filter(allowed).map(map),
    nextCursor: last ? Buffer.from(JSON.stringify(last)).toString('base64url') : null
  };
}
