import { Injectable, signal } from '@angular/core';

type Settings = { cognitoDomain: string; clientId: string };
type Challenge = { verifier: string; state: string; started: number };
const storageKey = 'aulatraza.pkce';

function urlSafe(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function parseSettings(value: Settings): Settings {
  const domain = new URL(value.cognitoDomain);
  if (
    domain.protocol !== 'https:' ||
    domain.origin !== value.cognitoDomain ||
    typeof value.clientId !== 'string' ||
    !/^[a-zA-Z0-9]+$/.test(value.clientId)
  ) {
    throw new Error('Configuración de acceso inválida.');
  }
  return value;
}

export function loopbackDemo(hostname: string, config: { localDemo?: boolean; orgId?: string }) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
    config?.localDemo === true && config.orgId === 'demo';
}

@Injectable({ providedIn: 'root' })
export class Session {
  private settings?: Settings;
  private access = '';
  private expires = 0;
  private timer?: ReturnType<typeof setTimeout>;
  readonly state = signal<'loading' | 'unavailable' | 'guest' | 'active'>('loading');
  readonly error = signal('');
  readonly demo = signal(false);

  async initialize() {
    this.state.set('loading');
    this.error.set('');
    this.settings = undefined;
    this.demo.set(false);
    const params = new URLSearchParams(location.search);
    if (params.has('code') || params.has('error'))
      history.replaceState(null, '', location.pathname);
    try {
      const response = await fetch('/runtime-config.json', {
        cache: 'no-store',
        credentials: 'omit',
      });
      if (!response.ok) throw new Error();
      const config = await response.json();
      if (loopbackDemo(location.hostname, config)) {
        this.demo.set(true);
        this.state.set('guest');
        return;
      }
      this.settings = parseSettings(config);
    } catch {
      this.state.set('unavailable');
      return;
    }
    this.state.set('guest');
    if (!params.has('code') && !params.has('error')) return;
    try {
      const saved = sessionStorage.getItem(storageKey);
      sessionStorage.removeItem(storageKey);
      const challenge: Challenge | null = saved && JSON.parse(saved);
      if (
        params.has('error') ||
        !challenge ||
        params.get('state') !== challenge.state ||
        Date.now() - challenge.started > 600_000
      )
        throw new Error();
      const token = await fetch(this.settings.cognitoDomain + '/oauth2/token', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'omit',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: this.settings.clientId,
          redirect_uri: location.origin + '/',
          code: params.get('code')!,
          code_verifier: challenge.verifier,
        }),
      });
      if (!token.ok) throw new Error();
      const data = await token.json();
      if (
        typeof data.access_token !== 'string' ||
        !data.access_token ||
        !Number.isFinite(data.expires_in) ||
        data.expires_in <= 0 ||
        data.token_type?.toLowerCase() !== 'bearer'
      )
        throw new Error();
      this.access = data.access_token;
      this.expires = Date.now() + data.expires_in * 1000;
      this.timer = setTimeout(() => this.expire(), data.expires_in * 1000);
      this.state.set('active');
    } catch {
      this.error.set('No se completó el acceso. Vuelve a iniciar sesión.');
    }
  }

  enterDemo() {
    if (!this.demo()) return;
    this.access = 'aulatraza-local-demo';
    this.expires = Infinity;
    this.state.set('active');
  }

  async login() {
    if (!this.settings) return;
    try {
      const verifier = urlSafe(crypto.getRandomValues(new Uint8Array(48)));
      const state = urlSafe(crypto.getRandomValues(new Uint8Array(32)));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      sessionStorage.setItem(storageKey, JSON.stringify({ verifier, state, started: Date.now() }));
      const url = new URL('/oauth2/authorize', this.settings.cognitoDomain);
      url.search = new URLSearchParams({
        client_id: this.settings.clientId,
        response_type: 'code',
        redirect_uri: location.origin + '/',
        scope: 'openid',
        state,
        code_challenge_method: 'S256',
        code_challenge: urlSafe(new Uint8Array(digest)),
      }).toString();
      location.assign(url.href);
    } catch {
      this.error.set('El navegador no pudo iniciar la sesión segura.');
    }
  }

  token(): string {
    if (!this.access || Date.now() >= this.expires) {
      this.expire();
      throw new Error('La sesión venció. Vuelve a iniciar sesión.');
    }
    return this.access;
  }

  expire() {
    clearTimeout(this.timer);
    this.access = '';
    this.expires = 0;
    this.state.set('guest');
  }

  logout() {
    this.expire();
    if (this.settings) {
      const url = new URL('/logout', this.settings.cognitoDomain);
      url.search = new URLSearchParams({
        client_id: this.settings.clientId,
        logout_uri: location.origin + '/',
      }).toString();
      location.assign(url.href);
    }
  }
}
