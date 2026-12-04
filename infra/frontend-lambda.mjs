// PUBLIC_ORIGIN supplies the trusted host for Angular, including behind CloudFront OAC.
const publicOrigin = new URL(process.env.PUBLIC_ORIGIN);
const privateHeaders = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };

export async function handler(event) {
  const method = event.requestContext.http.method;
  if (method !== 'GET' && method !== 'HEAD') {
    return { statusCode: 405, headers: { ...privateHeaders, allow: 'GET, HEAD' } };
  }
  const url = new URL(publicOrigin.origin);
  url.pathname = event.rawPath;
  if (url.pathname === '/runtime-config.json') {
    const config = {
      cognitoDomain: process.env.COGNITO_DOMAIN,
      clientId: process.env.COGNITO_CLIENT_ID,
      region: process.env.AWS_REGION,
    };
    return {
      statusCode: 200, headers: { ...privateHeaders, 'content-type': 'application/json' },
      body: method === 'HEAD' ? '' : JSON.stringify(config),
    };
  }
  // OAuth query parameters belong to the browser callback. SSR renders only the public shell.
  const { render } = await import('./server/server.mjs');
  const response = await render(new Request(url, { method: 'GET' }));
  if (!response) return { statusCode: 404, headers: privateHeaders, body: '' };
  return {
    statusCode: response.status,
    headers: { ...Object.fromEntries(response.headers), ...privateHeaders },
    body: method === 'HEAD' ? '' : await response.text(),
  };
}
