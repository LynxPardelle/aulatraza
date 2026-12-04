import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { Training } from './training';
import { RecordRow, TrainingApi, reportCsv } from './training-api';

const empty = { items: [], nextCursor: null };
const group = { id: 'north', name: 'Equipo Norte' };
const firstPage = { items: [group], nextCursor: 'page2' };

function setup() {
  const api = { page: vi.fn(), call: vi.fn(), upload: vi.fn() };
  TestBed.configureTestingModule({
    imports: [Training],
    providers: [{ provide: TrainingApi, useValue: api }],
  });
  const fixture = TestBed.createComponent(Training);
  const screen = fixture.componentInstance;
  screen.orgInput = 'demo';
  return { screen, fixture, api };
}

describe('Consola de capacitación', () => {
  it('muestra un catálogo vacío y pagina el directorio de grupos', async () => {
    const { screen, fixture, api } = setup();
    api.page.mockResolvedValueOnce(empty).mockResolvedValueOnce(firstPage);
    await screen.openOrganization();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No hay cursos registrados');
    screen.show('Grupos');
    api.page.mockResolvedValueOnce({
      items: [{ id: 'south', name: 'Equipo Sur' }],
      nextCursor: null,
    });
    await screen.moreGroups();
    expect(api.page).toHaveBeenLastCalledWith('demo', 'groups', 'page2');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Equipo Norte');
    expect(fixture.nativeElement.textContent).toContain('Equipo Sur');
  });

  it('limpia los datos de una organización anterior al recibir una denegación de acceso', async () => {
    const { screen, api, fixture } = setup();
    api.page.mockResolvedValueOnce(empty).mockResolvedValueOnce(firstPage);
    await screen.openOrganization();
    screen.orgInput = 'otra';
    api.page
      .mockRejectedValueOnce(new HttpErrorResponse({ status: 403 }))
      .mockResolvedValueOnce(empty);
    await screen.openOrganization();
    fixture.detectChanges();
    expect(screen.org()).toBe('');
    expect(screen.groups().items).toEqual([]);
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('permiso');
  });

  it('permite reintentar una lectura que falló', async () => {
    const { screen, api } = setup();
    api.page
      .mockRejectedValueOnce(new HttpErrorResponse({ status: 503 }))
      .mockResolvedValueOnce(empty);
    await screen.openOrganization();
    expect(screen.error()).toContain('Vuelve a intentarlo');
    api.page.mockResolvedValue(empty);
    await screen.openOrganization();
    expect(screen.org()).toBe('demo');
    expect(screen.error()).toBe('');
  });

  it('conserva el recibo y la versión del archivo si se pierde la respuesta de confirmación', async () => {
    const { screen, api } = setup();
    screen.org.set('demo');
    screen.group.set(group);
    screen.personId = 'p1';
    screen.selectedCourse = 'c1/1';
    screen.selectedFile = new File(['ficticio'], 'fixture.pdf', { type: 'application/pdf' });
    api.upload.mockResolvedValue({ uploadId: 'upload', sourceVersionId: 'v1' });
    api.call.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 })).mockResolvedValueOnce({});
    api.page.mockResolvedValue(empty);
    const form = document.createElement('form');
    await screen.submitEvidence(form);
    await screen.submitEvidence(form);
    expect(api.upload).toHaveBeenCalledTimes(1);
    expect(api.call.mock.calls[0]).toEqual(api.call.mock.calls[1]);
    expect(api.call.mock.calls[0][2]).toMatchObject({ sourceVersionId: 'v1', courseRevision: 1 });
    expect(api.call.mock.calls[0][3]).toBeTruthy();
  });

  it('exporta revisión, versión y nombres como texto, incluso con comas o fórmulas', () => {
    const csv = reportCsv([
      {
        participantName: '=SUM(0)',
        courseTitle: 'Curso, "A"',
        revision: 2,
        evidenceVersion: 'v-01',
      } as RecordRow,
    ]);
    expect(csv).toContain('evidenceVersion,revision');
    expect(csv).toContain('"\'=SUM(0)"');
    expect(csv).toContain('"Curso, ""A"""');
    expect(csv).toContain('"v-01","2"');
  });
});
