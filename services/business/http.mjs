import { ApiError, id, requireThat } from './model.mjs';
import { courses, groups } from './catalog.mjs';
import { upload, confirm, review, download, history, report } from './evidence.mjs';

const org = '/api/orgs/{orgId}';
const group = org + '/groups/{groupId}';
const evidence = group + '/evidence/{evidenceId}';
export const routes = {
  courses: { ['GET ' + org + '/courses']: courses, ['POST ' + org + '/courses']: courses },
  groups: { ['GET ' + org + '/groups']: groups, ['POST ' + org + '/groups']: groups,
    ['GET ' + group + '/participants']: groups, ['POST ' + group + '/participants']: groups },
  evidence: { ['POST ' + group + '/uploads']: upload, ['POST ' + group + '/evidence']: confirm,
    ['POST ' + evidence + '/review']: review, ['GET ' + evidence + '/download']: download, ['GET ' + evidence + '/history']: history },
  reports: { ['GET ' + group + '/report']: report }
};

function response(statusCode, value) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(value) };
}

export function buildHandler(service, dependencies) {
  return async event => {
    try {
      const action = routes[service]?.[event.routeKey];
      requireThat(typeof action === 'function', 404, 'Ruta inexistente.');
      const claims = event.requestContext?.authorizer?.jwt?.claims;
      requireThat(claims?.token_use === 'access' && typeof claims.sub === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(claims.sub), 401, 'Sesión no válida.');
      const method = event.routeKey.split(' ')[0];
      const params = event.pathParameters ?? {};
      let body = {};
      if (method === 'POST') {
        try {
          const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
          requireThat(typeof raw === 'string' && Buffer.byteLength(raw) <= 32768, 400, 'Cuerpo no válido.');
          body = JSON.parse(raw);
        } catch { throw new ApiError(400, 'JSON no válido.'); }
        requireThat(body && typeof body === 'object' && !Array.isArray(body), 400, 'Se requiere un objeto JSON.');
      }
      const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k,v]) => [k.toLowerCase(),v]));
      return response(200, await action({ ...dependencies, now: dependencies.now ?? (() => new Date()), org: id(params.orgId),
        groupId: event.routeKey.includes('{groupId}') ? id(params.groupId) : undefined,
        evidenceId: event.routeKey.includes('{evidenceId}') ? id(params.evidenceId) : undefined,
        operation: event.routeKey, query: event.queryStringParameters ?? {}, sub: claims.sub, method, headers, body }));
    } catch (error) {
      if (error instanceof ApiError) return response(error.status, { message: error.message });
      // Log only a bounded error class, never bodies, identifiers, URLs or file names.
      console.error('Business service failure', String(error?.name ?? 'Error').slice(0, 64));
      return response(500, { message: 'No se pudo completar la solicitud.' });
    }
  };
}
