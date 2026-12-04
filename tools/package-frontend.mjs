import assert from 'node:assert/strict';
import { access, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// An optional path tests the artifact produced by "sam build" without modifying it.
const builtPath = process.argv[2];
const bundle = builtPath ? pathToFileURL(resolve(builtPath) + '/') : new URL('../web/dist/aulatraza/', import.meta.url);
await access(new URL('server/server.mjs', bundle));
await access(new URL('browser/favicon.ico', bundle));
if (!builtPath) await copyFile(new URL('../infra/frontend-lambda.mjs', import.meta.url), new URL('index.mjs', bundle));

// Exercise the same built entry point that SAM zips for Lambda.
process.env.PUBLIC_ORIGIN = 'https://aulatraza.lynxpardelle.com';
process.env.NG_ALLOWED_HOSTS = 'aulatraza.lynxpardelle.com';
process.env.COGNITO_DOMAIN = 'https://example.auth.us-east-1.amazoncognito.com';
process.env.COGNITO_CLIENT_ID = 'example-client';
const { handler } = await import(new URL('index.mjs', bundle));
const invoke = (rawPath) => handler({ rawPath, requestContext: { http: { method: 'GET' } } });
const page = await invoke('/');
assert.equal(page.statusCode, 200);
assert.match(page.body, /<app-root[^>]*>[\s\S]+<\/app-root>/);
assert.match(page.body, /ng-server-context=/);
const config = await invoke('/runtime-config.json');
assert.equal(JSON.parse(config.body).clientId, 'example-client');
console.log('Angular SSR Lambda rendered the application and returned public OAuth configuration.');
