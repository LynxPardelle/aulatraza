import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { handler } from './health/index.mjs';

process.env.PRODUCT_SLUG ??= 'aulatraza';

export function createLocalServer(demo) {
  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/health') {
      const result = await handler();
      res.writeHead(result.statusCode, result.headers).end(result.body);
      return;
    }
    if (demo) return demo(req, res);
    res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'not_found' }));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const demo = process.argv.includes('--demo') ? (await import('../tools/demo.mjs')).createDemo() : undefined;
  const server = createLocalServer(demo);
  const port = Number(process.env.PORT ?? 4201);
  server.listen(port, '127.0.0.1', () => console.log('API local http://127.0.0.1:' + port + '/api/health'));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
}
