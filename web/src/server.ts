import { AngularAppEngine, createRequestHandler } from '@angular/ssr';

declare const process: { env: Record<string, string | undefined> };
const publicOrigin = process.env['PUBLIC_ORIGIN'];
const engine = new AngularAppEngine({
  allowedHosts: [
    'localhost',
    '127.0.0.1',
    ...(publicOrigin ? [new URL(publicOrigin).hostname] : []),
  ],
});

export async function render(request: Request) {
  return engine.handle(request);
}

export const reqHandler = createRequestHandler(render);
