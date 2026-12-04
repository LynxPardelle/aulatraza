import { afterEach, describe, expect, it, vi } from 'vitest';
import { Session, loopbackDemo, parseSettings } from './session';

describe('Retorno de Cognito', () => {
  it('habilita la demo sólo con indicador explícito en el entorno de loopback', () => {
    expect(loopbackDemo('localhost', {localDemo:true,orgId:'demo'})).toBe(true);
    expect(loopbackDemo('127.0.0.1', {orgId:'demo'})).toBe(false);
    expect(loopbackDemo('aulatraza.lynxpardelle.com', {localDemo:true,orgId:'demo'})).toBe(false);
    expect(() => parseSettings({cognitoDomain:'https://auth.example.com',clientId:undefined!})).toThrow();
  });
  const settings = {
    cognitoDomain: 'https://demo.auth.us-east-1.amazoncognito.com',
    clientId: 'demo123',
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });
  it('rechaza un callback con estado distinto sin enviar el código', async () => {
    const net = vi.fn().mockResolvedValue(Response.json(settings));
    vi.stubGlobal('fetch', net);
    history.replaceState(null, '', '/?code=fixture&state=otra');
    sessionStorage.setItem(
      'aulatraza.pkce',
      JSON.stringify({ state: 'correcta', verifier: 'fixture', started: Date.now() }),
    );
    const session = new Session();
    await session.initialize();
    expect(session.state()).toBe('guest');
    expect(session.error()).toBeTruthy();
    expect(net).toHaveBeenCalledTimes(1);
    expect(location.search).toBe('');
    expect(sessionStorage.length).toBe(0);
  });
  it('intercambia el código con el verificador y termina la sesión cuando se cierra', async () => {
    const net = vi
      .fn()
      .mockResolvedValueOnce(Response.json(settings))
      .mockResolvedValueOnce(
        Response.json({ access_token: 'ficticio', token_type: 'Bearer', expires_in: 900 }),
      );
    vi.stubGlobal('fetch', net);
    history.replaceState(null, '', '/?code=fixture&state=match');
    sessionStorage.setItem(
      'aulatraza.pkce',
      JSON.stringify({ state: 'match', verifier: 'fixture-secreta', started: Date.now() }),
    );
    const session = new Session();
    await session.initialize();
    expect(session.state()).toBe('active');
    expect(session.token()).toBe('ficticio');
    expect(net.mock.calls[1][0]).toBe(settings.cognitoDomain + '/oauth2/token');
    expect(net.mock.calls[1][1].body.get('code_verifier')).toBe('fixture-secreta');
    expect(sessionStorage.length).toBe(0);
    session.expire();
    expect(() => session.token()).toThrow();
  });
});
