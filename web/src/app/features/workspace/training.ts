import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Session } from './session';
import {
  Course,
  Group,
  Participant,
  Page,
  RecordRow,
  TrainingApi,
  problem,
  reportCsv,
  segment,
} from './training-api';

type Tab = 'Cursos' | 'Grupos' | 'Evidencias';
const empty = <T>(): Page<T> => ({ items: [], nextCursor: null });
function append<T>(previous: Page<T>, incoming: Page<T>): Page<T> {
  return { items: [...previous.items, ...incoming.items], nextCursor: incoming.nextCursor };
}
const statusLabels: Record<string, string> = {
  pending: 'Pendiente',
  accepted: 'Aceptada',
  rejected: 'Rechazada',
  revoked: 'Revocada',
  current: 'Vigente',
  expired: 'Vencida',
  missing: 'Faltante',
  'wrong-course': 'Curso distinto',
  'wrong-revision': 'Revisión distinta',
};

@Component({ selector: 'app-training', imports: [FormsModule], templateUrl: './training.html' })
export class Training {
  private readonly api = inject(TrainingApi);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly tab = signal<Tab>('Cursos');
  readonly tabs: Tab[] = ['Cursos', 'Grupos', 'Evidencias'];
  readonly courses = signal(empty<Course>());
  readonly groups = signal(empty<Group>());
  readonly people = signal(empty<Participant>());
  readonly records = signal(empty<RecordRow>());
  readonly org = signal('');
  readonly group = signal<Group | null>(null);
  readonly currentRow = signal<RecordRow | null>(null);
  readonly history = signal<Page<RecordRow> | null>(null);
  selectedFile: File | null = null;
  orgInput = inject(Session).demo() ? 'demo' : '';
  date = this.today();
  filterCourse = '';
  filterPerson = '';
  private reportFilters: Record<string, string> = {};
  private reportDate = this.date;
  reviewReason = '';
  courseId = '';
  courseRevision = 0;
  courseTitle = '';
  courseDescription = '';
  validityDays: number | null = null;
  personId = '';
  selectedCourse = '';
  completion = this.today();
  private replacement: RecordRow | null = null;
  readonly replacing = signal('');
  private staged?: {
    file: File;
    org: string;
    group: string;
    uploadId: string;
    sourceVersionId: string;
  };
  private readonly keys = new Map<string, string>();

  private today() {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  }

  async run(work: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await work();
    } catch (e) {
      this.error.set(problem(e));
    } finally {
      this.busy.set(false);
    }
  }

  openOrganization() {
    return this.run(async () => {
      this.org.set('');
      this.resetGroup();
      this.groups.set(empty());
      this.courses.set(empty());
      this.editCourse();
      const org = this.orgInput.trim();
      segment(org);
      const [courses, groups] = await Promise.all([
        this.api.page<Course>(org, 'courses'),
        this.api.page<Group>(org, 'groups'),
      ]);
      this.org.set(org);
      this.courses.set(courses);
      this.groups.set(groups);
      this.tab.set('Cursos');
    });
  }

  private resetGroup() {
    this.group.set(null);
    this.people.set(empty());
    this.records.set(empty());
    this.currentRow.set(null);
    this.history.set(null);
    this.reportFilters = {};
    this.filterPerson = '';
    this.filterCourse = '';
    this.keys.clear();
    this.prepareEvidence();
  }

  changeGroup(group: Group) {
    return this.run(async () => {
      this.resetGroup();
      const people = await this.api.page<Participant>(
        this.org(),
        'groups/' + segment(group.id) + '/participants',
      );
      this.group.set(group);
      this.people.set(people);
      this.tab.set('Grupos');
    });
  }

  show(tab: Tab) {
    this.tab.set(tab);
    this.error.set('');
    this.notice.set('');
    if (tab === 'Evidencias' && this.group()) void this.refreshReport();
  }

  moreCourses() {
    return this.run(async () =>
      this.courses.set(
        append(
          this.courses(),
          await this.api.page<Course>(this.org(), 'courses', this.courses().nextCursor!),
        ),
      ),
    );
  }
  moreGroups() {
    return this.run(async () =>
      this.groups.set(
        append(
          this.groups(),
          await this.api.page<Group>(this.org(), 'groups', this.groups().nextCursor!),
        ),
      ),
    );
  }
  morePeople() {
    return this.run(async () =>
      this.people.set(
        append(
          this.people(),
          await this.api.page<Participant>(
            this.org(),
            this.groupPath() + '/participants',
            this.people().nextCursor!,
          ),
        ),
      ),
    );
  }

  editCourse(course?: Course) {
    this.courseId = course?.id ?? '';
    this.courseRevision = course?.revision ?? 0;
    this.courseTitle = course?.title ?? '';
    this.courseDescription = course?.description ?? '';
    this.validityDays = course?.validityDays ?? null;
  }

  saveCourse() {
    return this.run(async () => {
      await this.api.call(this.org(), 'courses', {
        id: this.courseId,
        title: this.courseTitle,
        description: this.courseDescription,
        expectedRevision: this.courseRevision,
        validityDays: this.validityDays,
      });
      this.editCourse();
      this.courses.set(await this.api.page(this.org(), 'courses'));
      this.notice.set('Revisión de curso guardada.');
    });
  }

  addGroup(
    form: HTMLFormElement,
    id: string,
    name: string,
    instructors: string,
    reviewers: string,
  ) {
    return this.run(async () => {
      const subs = (input: string) =>
        input
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      await this.api.call(this.org(), 'groups', {
        id,
        name,
        instructorSubs: subs(instructors),
        reviewerSubs: subs(reviewers),
      });
      form.reset();
      this.groups.set(await this.api.page(this.org(), 'groups'));
      this.notice.set('Grupo creado.');
    });
  }

  addPerson(form: HTMLFormElement, id: string, name: string) {
    return this.run(async () => {
      const path = this.groupPath() + '/participants';
      await this.api.call(this.org(), path, { id, name });
      form.reset();
      this.people.set(await this.api.page(this.org(), path));
      this.notice.set('Participante inscrito.');
    });
  }

  private groupPath() {
    return 'groups/' + segment(this.group()!.id);
  }
  private pageOfReport(cursor = '') {
    return this.api.page<RecordRow>(this.org(), this.groupPath() + '/report', cursor, {
      onDate: this.reportDate,
      ...this.reportFilters,
    });
  }

  refreshReport() {
    return this.run(async () => {
      this.reportDate = this.date;
      this.reportFilters = {};
      if (this.filterCourse) this.reportFilters['courseId'] = segment(this.filterCourse.trim());
      if (this.filterPerson)
        this.reportFilters['participantId'] = segment(this.filterPerson.trim());
      this.records.set(empty());
      this.currentRow.set(null);
      this.records.set(await this.pageOfReport());
    });
  }
  moreRecords() {
    return this.run(async () =>
      this.records.set(append(this.records(), await this.pageOfReport(this.records().nextCursor!))),
    );
  }
  exportReport() {
    return this.run(async () => {
      const all: RecordRow[] = [];
      const cursors = new Set<string>();
      let cursor = '';
      do {
        if (cursors.has(cursor))
          throw new Error('El reporte recibió una página repetida. Actualiza y vuelve a intentar.');
        cursors.add(cursor);
        const page = await this.pageOfReport(cursor);
        all.push(...page.items);
        cursor = page.nextCursor || '';
      } while (cursor);
      const url = URL.createObjectURL(
        new Blob([reportCsv(all)], { type: 'text/csv;charset=utf-8' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'AulaTraza-' + this.group()!.id + '-' + this.reportDate + '.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.notice.set('Reporte exportado · ' + all.length + (all.length === 1 ? ' registro.' : ' registros.'));
    });
  }

  status(value: string | null) {
    return value ? (statusLabels[value] ?? value) : 'Sin evaluar';
  }
  selectRecord(row: RecordRow) {
    this.currentRow.set(row);
    this.history.set(null);
    this.reviewReason = '';
  }

  loadHistory(row: RecordRow) {
    return this.run(async () => {
      const previous = this.history() ?? empty<RecordRow>();
      const page = await this.api.page<RecordRow>(
        this.org(),
        this.groupPath() + '/evidence/' + segment(row.id) + '/history',
        previous.nextCursor ?? '',
      );
      this.history.set(append(previous, page));
    });
  }

  download(row: RecordRow) {
    return this.run(async () => {
      const path =
        this.groupPath() + '/evidence/' + segment(row.id) + '/download?revision=' + row.revision;
      const { url } = await this.api.call<{ url: string }>(this.org(), path);
      const a = document.createElement('a');
      a.href = this.api.fileUrl(url);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    });
  }

  private key(body: object) {
    const signature = JSON.stringify(body);
    const key = this.keys.get(signature) ?? crypto.randomUUID();
    this.keys.set(signature, key);
    return key;
  }

  review(row: RecordRow, decision: string) {
    return this.run(async () => {
      const body = { expectedRevision: row.revision, decision, reason: this.reviewReason.trim() };
      if (!body.reason) throw new Error('Escribe el motivo de la decisión.');
      await this.api.call(
        this.org(),
        this.groupPath() + '/evidence/' + segment(row.id) + '/review',
        body,
        this.key({ id: row.id, ...body }),
      );
      this.currentRow.set(null);
      this.records.set(await this.pageOfReport());
      this.notice.set('Decisión registrada sobre la versión revisada.');
    });
  }

  prepareEvidence(row?: RecordRow) {
    this.replacement = row ?? null;
    this.replacing.set(row?.id ?? '');
    this.personId = row?.participantId ?? '';
    this.selectedCourse = row ? row.courseId + '/' + row.courseRevision : '';
    this.completion = row?.completedOn ?? this.today();
    this.staged = undefined;
    this.selectedFile = null;
  }

  submitEvidence(form: HTMLFormElement) {
    return this.run(async () => {
      const file = this.selectedFile;
      if (!file) throw new Error('Selecciona el PDF que respalda la realización.');
      const org = this.org(),
        group = this.group()!.id;
      if (
        !this.staged ||
        this.staged.file !== file ||
        this.staged.org !== org ||
        this.staged.group !== group
      ) {
        this.staged = { org, group, file, ...(await this.api.upload(org, group, file)) };
      }
      const [courseId, revision] = this.selectedCourse.split('/');
      const body = {
        id: this.replacement?.id ?? this.staged.uploadId,
        expectedRevision: this.replacement?.revision ?? 0,
        participantId: this.personId,
        courseId,
        courseRevision: Number(revision),
        completedOn: this.completion,
        uploadId: this.staged.uploadId,
        sourceVersionId: this.staged.sourceVersionId,
      };
      await this.api.call(org, this.groupPath() + '/evidence', body, this.key(body));
      form.reset();
      this.prepareEvidence();
      this.currentRow.set(null);
      this.records.set(await this.pageOfReport());
      this.notice.set('Evidencia registrada y pendiente de revisión.');
    });
  }
}
