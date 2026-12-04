import { authorize, groupKey, id, integer, key, label, list, orgKey, putNew, putNext, requireThat, revisionKey, roles, withoutKeys } from './model.mjs';
import { writeCatalog } from './receipts.mjs';

export async function courses(ctx) {
  const { guards } = await authorize(ctx, ctx.method === 'GET' ? roles : ['coordinator']);
  const pk = orgKey(ctx.org);
  if (ctx.method === 'GET') return list(ctx, pk, 'COURSE#', withoutKeys);
  const b = ctx.body;
  const courseId = id(b.id);
  const expected = integer(b.expectedRevision);
  const course = {
    id: courseId, title: label(b.title), description: b.description ? label(b.description, 2400) : '',
    validityDays: b.validityDays === null ? null : integer(b.validityDays, 1, 36500), revision: expected + 1
  };
  return writeCatalog(ctx, course, course, [...guards,
    putNext({ ...key(pk, 'COURSE#' + courseId), ...course }, expected),
    putNew({ ...revisionKey(ctx.org, courseId, course.revision), ...course })
  ]);
}

function assignments(values = []) {
  requireThat(Array.isArray(values) && values.length <= 100, 400, 'Asignaciones de grupo no válidas.');
  return [...new Set(values.map(id))];
}

export async function groups(ctx) {
  const { member, guards } = await authorize(ctx, ctx.method === 'GET' ? roles : ['coordinator'], Boolean(ctx.groupId));
  if (ctx.groupId) {
    const pk = groupKey(ctx.org, ctx.groupId);
    if (ctx.method === 'GET') return list(ctx, pk, 'PERSON#', withoutKeys);
    const person = { id: id(ctx.body.id), name: label(ctx.body.name) };
    return writeCatalog(ctx, person, person, [...guards, putNew({ ...key(pk, 'PERSON#' + person.id), ...person })]);
  }
  const pk = orgKey(ctx.org);
  if (ctx.method === 'GET') {
    const listKey = member.role === 'coordinator' ? pk : [pk, 'ASSIGNED', member.role, ctx.sub].join('#');
    return list(ctx, listKey, 'GROUP#', row => ({ id: row.id, name: row.name }));
  }
  const b = ctx.body;
  const group = { id: id(b.id), name: label(b.name), instructorSubs: assignments(b.instructorSubs), reviewerSubs: assignments(b.reviewerSubs) };
  requireThat(group.instructorSubs.length + group.reviewerSubs.length <= 97, 400, 'Un grupo admite hasta 97 asignaciones.');
  const assignmentRows = [];
  for (const [role, subjects] of [['instructor', group.instructorSubs], ['reviewer', group.reviewerSubs]]) {
    for (const subject of subjects) {
      assignmentRows.push(putNew({ ...key([pk, 'ASSIGNED', role, subject].join('#'), 'GROUP#' + group.id), id: group.id, name: group.name }));
    }
  }
  return writeCatalog(ctx, group, { id: group.id, name: group.name }, [...guards, putNew({ ...key(pk, 'GROUP#' + group.id), ...group }), ...assignmentRows]);
}
