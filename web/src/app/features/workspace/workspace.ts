import { afterNextRender, Component, inject } from '@angular/core';
import { HealthStore } from './health.store';
import { Session } from './session';
import { Training } from './training';

@Component({ selector: 'app-workspace', imports: [Training], templateUrl: './workspace.html' })
export class Workspace {
  readonly store = inject(HealthStore);
  readonly session = inject(Session);
  constructor() {
    afterNextRender(() => {
      void this.store.refresh();
      void this.session.initialize();
    });
  }
}
