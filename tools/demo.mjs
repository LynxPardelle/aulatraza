import { randomUUID } from 'node:crypto';
import { buildHandler, routes } from '../services/business/http.mjs';
import { MemoryStore } from '../services/business/fixtures.mjs';
import { matchesPdf } from '../services/business/pdf.mjs';
import { ApiError } from '../services/business/model.mjs';

const maxFile = 5 * 1024 * 1024;
const portHosts = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, 'Archivo o solicitud demasiado grande.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// A disposable local adapter for the S3 upload and exact-version download contracts.
class DemoFiles {
  tickets = new Map();
  objects = new Map();
  links = new Map();
  bytes = 0;

  async upload(spec) {
    const ticket = randomUUID();
    this.tickets.set(ticket, spec);
    return { url: '/demo-files/' + ticket, fields: {} };
  }

  async archive(spec, version, key) {
    const data = this.objects.get(spec.path + ':' + version);
    if (!data) throw new ApiError(400, 'Falta la versión de la carga.');
    this.objects.set(key + ':' + version, data);
    return version;
  }

  async download(key, version) {
    const data = this.objects.get(key + ':' + version);
    if (!data) throw new ApiError(404, 'Archivo inexistente.');
    const ticket = randomUUID();
    this.links.set(ticket, { data, expires: Date.now() + 60000 });
    return '/demo-files/' + ticket;
  }

  async serve(req, res, ticket) {
    if (req.method === 'POST') {
      const spec = this.tickets.get(ticket);
      if (!spec) throw new ApiError(404, 'Carga inexistente.');
      const body = await readBody(req, maxFile + 65536);
      const form = await new Response(body, { headers: { 'Content-Type': req.headers['content-type'] ?? '' } }).formData();
      const file = form.get('file');
      if (!(file instanceof Blob) || file.type !== spec.contentType || file.size !== spec.size) throw new ApiError(400, 'Archivo inválido.');
      const data = Buffer.from(await file.arrayBuffer());
      if (!matchesPdf(data, spec)) throw new ApiError(400, 'El PDF no corresponde a la carga.');
      if (this.bytes + data.length > 48 * 1024 * 1024) throw new ApiError(413, 'Reinicia la demo para liberar su memoria.');
      const version = randomUUID();
      this.tickets.delete(ticket);
      this.bytes += data.length;
      this.objects.set(spec.path + ':' + version, data);
      res.writeHead(204, { 'x-amz-version-id': version }).end();
      return;
    }
    const link = this.links.get(ticket);
    if (req.method !== 'GET' || !link || link.expires < Date.now()) throw new ApiError(404, 'Descarga inexistente o vencida.');
    res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="evidencia.pdf"',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(link.data);
  }
}

export function createDemo() {
  const store = new MemoryStore([
    { pk: 'ORG#demo', sk: 'MEMBER#demo-user', role: 'coordinator', active: true },
  ]);
  const files = new DemoFiles();
  const matchers = [];
  for (const [service, methods] of Object.entries(routes)) {
    const invoke = buildHandler(service, { store, files });
    for (const routeKey of Object.keys(methods)) {
      const [method, path] = routeKey.split(' ');
      const pattern = new RegExp('^' + path.replace(/\{(\w+)\}/g, '(?<$1>[a-zA-Z0-9_-]+)') + '$');
      matchers.push({ method, pattern, routeKey, invoke });
    }
  }
  return async (req, res) => {
    try {
      if (!portHosts.test(req.headers.host ?? '') || (req.headers.origin && !portHosts.test(new URL(req.headers.origin).host))) {
        throw new ApiError(403, 'La demo sólo está disponible en loopback.');
      }
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/runtime-config.json') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ localDemo: true, orgId: 'demo' }));
        return;
      }
      if (url.pathname.startsWith('/demo-files/')) return await files.serve(req, res, url.pathname.slice('/demo-files/'.length));
      const route = matchers.find(r => r.method === req.method && r.pattern.test(url.pathname));
      if (!route) throw new ApiError(404, 'Ruta inexistente.');
      if (req.headers.authorization !== 'Bearer aulatraza-local-demo') throw new ApiError(401, 'Se requiere sesión de demostración.');
      const result = await route.invoke({ routeKey: route.routeKey, pathParameters: route.pattern.exec(url.pathname).groups,
        requestContext: { authorizer: { jwt: { claims: { sub: 'demo-user', token_use: 'access' } } } },
        headers: req.headers, queryStringParameters: Object.fromEntries(url.searchParams),
        body: req.method === 'POST' ? (await readBody(req, 32768)).toString('utf8') : undefined });
      res.writeHead(result.statusCode, result.headers).end(result.body);
    } catch (err) {
      res.writeHead(err instanceof ApiError ? err.status : 400, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ message: err instanceof ApiError ? err.message : 'Solicitud inválida.' }));
    }
  };
}
