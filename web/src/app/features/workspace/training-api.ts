import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Session } from './session';

export type Page<T> = { items: T[]; nextCursor: string | null };
export type Course = {
  id: string;
  title: string;
  revision: number;
  validityDays: number | null;
  description: string;
};
export type Group = { id: string; name: string };
export type Participant = { id: string; name: string };
export type RecordRow = {
  id: string;
  groupId: string;
  participantId: string;
  participantName: string;
  courseId: string;
  courseTitle: string;
  courseRevision: number;
  completedOn: string;
  reviewStatus: string;
  validityStatus: string | null;
  validUntil: string | null;
  evidenceVersion: string;
  revision: number;
  reviewReason?: string;
};

export function segment(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value))
    throw new Error(
      'Revisa el identificador. Usa hasta 80 caracteres y comienza por una letra o número.',
    );
  return encodeURIComponent(value);
}

export function problem(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 401:
        return 'La sesión venció. Vuelve a iniciar sesión.';
      case 403:
        return 'Tu cuenta no tiene permiso para esta operación.';
      case 400:
      case 422:
        return 'Revisa los campos, las fechas y los identificadores.';
      case 404:
        return 'El registro solicitado no está disponible.';
      case 409:
        return 'El registro cambió. Actualiza la lista antes de continuar.';
      default:
        return 'No se pudo contactar con el servicio. Vuelve a intentarlo.';
    }
  }
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

export function reportCsv(rows: RecordRow[]): string {
  const columns: (keyof RecordRow)[] = [
    'groupId',
    'id',
    'participantId',
    'participantName',
    'courseId',
    'courseTitle',
    'courseRevision',
    'completedOn',
    'reviewStatus',
    'reviewReason',
    'validityStatus',
    'validUntil',
    'evidenceVersion',
    'revision',
  ];
  const cell = (value: unknown) => {
    let text = String(value ?? '');
    if (/^[\s\uFEFF]*[=+@-]|^[\r\n\t]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return (
    '\uFEFF' +
    [columns.join(','), ...rows.map((row) => columns.map((key) => cell(row[key])).join(','))].join(
      '\r\n',
    )
  );
}

@Injectable({ providedIn: 'root' })
export class TrainingApi {
  private readonly http = inject(HttpClient);
  private readonly session = inject(Session);

  fileUrl(raw: string): string {
    const url = new URL(raw, location.origin);
    const demoFile = this.session.demo() && url.origin === location.origin &&
      ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && url.pathname.startsWith('/demo-files/');
    if (this.session.demo() ? !demoFile : url.protocol !== 'https:') throw new Error('La dirección del archivo es inválida.');
    return url.href;
  }

  async call<T>(org: string, path: string, body?: object, receipt?: string): Promise<T> {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.session.token() };
    if (receipt) headers['Idempotency-Key'] = receipt;
    try {
      return await firstValueFrom(
        this.http.request<T>(body ? 'POST' : 'GET', '/api/orgs/' + segment(org) + '/' + path, {
          headers,
          body,
          transferCache: false,
        }),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401) this.session.expire();
      throw err;
    }
  }

  page<T>(org: string, path: string, cursor = '', filters: Record<string, string> = {}) {
    const search = new URLSearchParams(filters);
    if (cursor) search.set('cursor', cursor);
    return this.call<Page<T>>(org, path + (search.size ? '?' + search : ''));
  }

  async upload(org: string, group: string, file: File) {
    if (file.type !== 'application/pdf' || !file.size || file.size > 5 * 1024 * 1024) {
      throw new Error('Selecciona un PDF de hasta 5 MiB.');
    }
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const sha256 = btoa(String.fromCharCode(...new Uint8Array(hash)));
    const ticket = await this.call<{
      uploadId: string;
      url: string;
      fields: Record<string, string>;
    }>(org, 'groups/' + segment(group) + '/uploads', {
      contentType: file.type,
      size: file.size,
      sha256,
    });
    const uploadUrl = this.fileUrl(ticket.url);
    const form = new FormData();
    for (const [key, value] of Object.entries(ticket.fields)) form.append(key, value);
    form.append('file', file);
    const result = await fetch(uploadUrl, { method: 'POST', body: form, credentials: 'omit' });
    const sourceVersionId = result.headers.get('x-amz-version-id');
    if (!result.ok || !sourceVersionId)
      throw new Error('No pudimos confirmar la versión del PDF. Repite la carga.');
    return { uploadId: ticket.uploadId, sourceVersionId };
  }
}
