import { randomUUID } from 'node:crypto';
import { evaluateCourseEvidence } from '../domain/course-evidence.mjs';
import { ApiError, MAX_BYTES, authorize, civil, digest, groupKey, id, integer, key, label, list, putNew, putNext, requireThat, revisionKey, roles } from './model.mjs';
import { runOnce, saveReceipt } from './receipts.mjs';

const evidenceKey = (ctx, evidenceId) => key(groupKey(ctx.org, ctx.groupId), 'EVIDENCE#' + evidenceId);
const historyPartition = (ctx, evidenceId) => groupKey(ctx.org, ctx.groupId) + '#EVIDENCE#' + evidenceId;
const historyKey = (ctx, evidenceId, revision) => key(historyPartition(ctx, evidenceId), 'REV#' + String(revision).padStart(8, '0'));
const uploadKey = (ctx, uploadId) => key(groupKey(ctx.org, ctx.groupId), 'UPLOAD#' + uploadId);

export async function upload(ctx) {
  const { guards } = await authorize(ctx, ['coordinator', 'instructor'], true);
  const { contentType, sha256 } = ctx.body;
  const size = integer(ctx.body.size, 1, MAX_BYTES);
  requireThat(contentType === 'application/pdf', 400, 'Se requiere un PDF.');
  requireThat(typeof sha256 === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(sha256) &&
    Buffer.from(sha256, 'base64').toString('base64') === sha256, 400, 'SHA-256 no válido.');
  const uploadId = randomUUID();
  const path = ['staging', ctx.org, ctx.groupId, ctx.sub, uploadId].join('/') + '.pdf';
  const specification = { path, contentType, sha256, size };
  const form = await ctx.files.upload(specification);
  const expiresAt = Math.floor(ctx.now().getTime() / 1000) + 7 * 86400;
  await ctx.store.write([...guards, putNew({ ...uploadKey(ctx, uploadId), ...specification, owner: ctx.sub, revision: 0, expiresAt })]);
  return { uploadId, ...form };
}

async function commit(ctx, proof, actions, record, expected) {
  const result = { id: record.id, revision: record.revision, evidenceVersion: record.evidenceVersion, reviewStatus: record.reviewStatus };
  await ctx.store.write([...actions,
    putNext({ ...evidenceKey(ctx, record.id), ...record }, expected),
    putNew({ ...historyKey(ctx, record.id, record.revision), ...record }),
    saveReceipt(proof, result)
  ]);
  return result;
}

export async function confirm(ctx) {
  const { guards } = await authorize(ctx, ['coordinator', 'instructor'], true);
  const b = ctx.body;
  const command = {
    id: id(b.id), expectedRevision: integer(b.expectedRevision), participantId: id(b.participantId),
    courseId: id(b.courseId), courseRevision: integer(b.courseRevision, 1), completedOn: civil(b.completedOn),
    uploadId: id(b.uploadId), sourceVersionId: label(b.sourceVersionId, 1024)
  };
  requireThat(command.sourceVersionId !== 'null', 400, 'Se requiere una versión S3.');
  return runOnce(ctx, command, async proof => {
    const pKey = key(groupKey(ctx.org, ctx.groupId), 'PERSON#' + command.participantId);
    const uKey = uploadKey(ctx, command.uploadId);
    const [person, course, staging, previous] = await Promise.all([
      ctx.store.get(pKey), ctx.store.get(revisionKey(ctx.org, command.courseId, command.courseRevision)),
      ctx.store.get(uKey), ctx.store.get(evidenceKey(ctx, command.id))
    ]);
    requireThat(person && course, 404, 'Participante o revisión de curso inexistente.');
    try {
      evaluateCourseEvidence(course, { ...command, revoked: false }, command.completedOn);
    } catch { throw new ApiError(400, 'La vigencia excede el calendario admitido.'); }
    requireThat(staging && staging.owner === ctx.sub, 403, 'Carga no autorizada.');
    requireThat(staging.expiresAt > Math.floor(ctx.now().getTime() / 1000), 410, 'La carga temporal caducó.');
    requireThat(staging.revision === 0 && (previous?.revision ?? 0) === command.expectedRevision, 409, 'La carga o el registro cambió.');
    requireThat(!previous || (previous.participantId === person.id && previous.courseId === course.id), 409, 'El registro corresponde a otra realización.');
    const archiveKey = ['evidence', ctx.org, ctx.groupId, command.id, command.uploadId, digest(command.sourceVersionId)].join('/') + '.pdf';
    const version = await ctx.files.archive(staging, command.sourceVersionId, archiveKey);
    const record = {
      id: command.id, groupId: ctx.groupId, participantId: person.id, participantName: person.name,
      courseId: course.id, courseTitle: course.title, courseRevision: course.revision, validityDays: course.validityDays,
      completedOn: command.completedOn, revision: command.expectedRevision + 1,
      reviewStatus: 'pending', reviewReason: null, submittedBy: ctx.sub, submittedAt: ctx.now().toISOString(),
      archiveKey, evidenceVersion: version, sha256: staging.sha256, size: staging.size
    };
    return commit(ctx, proof, [...guards, { check: pKey, exists: true },
      { put: { ...staging, revision: 1 }, equals: { revision: 0, owner: ctx.sub } }
    ], record, command.expectedRevision);
  });
}

export async function review(ctx) {
  const { guards } = await authorize(ctx, ['coordinator', 'reviewer'], true);
  const { decision } = ctx.body;
  requireThat(['accepted', 'rejected', 'revoked'].includes(decision), 400, 'Decisión no válida.');
  const command = { id: ctx.evidenceId, expectedRevision: integer(ctx.body.expectedRevision, 1), decision, reason: label(ctx.body.reason, 1000) };
  return runOnce(ctx, command, async proof => {
    const previous = await ctx.store.get(evidenceKey(ctx, command.id));
    requireThat(previous, 404, 'Evidencia inexistente.');
    requireThat(previous.revision === command.expectedRevision, 409, 'La evidencia cambió desde la consulta.');
    requireThat(previous.reviewStatus === (decision === 'revoked' ? 'accepted' : 'pending'), 409, 'Transición de revisión no válida.');
    const { pk, sk, ...snapshot } = previous;
    return commit(ctx, proof, guards, { ...snapshot, reviewStatus: decision, reviewReason: command.reason,
      reviewedBy: ctx.sub, reviewedAt: ctx.now().toISOString(), revision: command.expectedRevision + 1 }, command.expectedRevision);
  });
}

export async function download(ctx) {
  await authorize(ctx, roles, true);
  const revision = integer(Number(ctx.query.revision), 1);
  const row = await ctx.store.get(historyKey(ctx, ctx.evidenceId, revision));
  requireThat(row, 404, 'Versión de evidencia inexistente.');
  return { url: await ctx.files.download(row.archiveKey, row.evidenceVersion) };
}

export async function report(ctx) {
  await authorize(ctx, roles, true);
  const date = civil(ctx.query.onDate ?? ctx.now().toISOString().slice(0, 10));
  const course = ctx.query.courseId === undefined ? null : id(ctx.query.courseId);
  const person = ctx.query.participantId === undefined ? null : id(ctx.query.participantId);
  return list(ctx, groupKey(ctx.org, ctx.groupId), 'EVIDENCE#', row => projection(row, date),
    row => (!course || row.courseId === course) && (!person || row.participantId === person));
}

export async function history(ctx) {
  await authorize(ctx, roles, true);
  const date = civil(ctx.query.onDate ?? ctx.now().toISOString().slice(0, 10));
  return list(ctx, historyPartition(ctx, ctx.evidenceId), 'REV#', row => projection(row, date));
}

function projection(row, date) {
  let validity = { status: null, validUntil: null };
  if (row.reviewStatus === 'accepted' || row.reviewStatus === 'revoked') {
    validity = evaluateCourseEvidence({ id: row.courseId, revision: row.courseRevision, validityDays: row.validityDays },
      { courseId: row.courseId, courseRevision: row.courseRevision, revoked: row.reviewStatus === 'revoked', completedOn: row.completedOn }, date);
  }
  const { pk, sk, archiveKey, validityDays, ...fields } = row;
  return { ...fields, validityStatus: validity.status, validUntil: validity.validUntil };
}
