// The devtools' side panel. See devtools in ../devtools.ts.
import type { SourceRange } from '../../../core/typst-document/typst-document';
import type { EngineMemoryLog } from '../model/engine-memory';
import type { ContributionLog } from '../recording/contributions';
import type { EventLog } from '../recording/event-log';
import { ContributionsTab } from './contributions-tab';
import { DocumentTab, type ShownDocument } from './document-tab';
import { element, type Tab } from './dom';
import { EventsTab } from './events-tab';
import { MemoryLine } from './memory-line';
import { PerformanceTab, type Measuring } from './performance-tab';

/**
 * The panel in `body`: the engine's memory in a line on top, then four tabs (the shown file's document, the
 * contributions, the events, the measurements). `changed(tab)` redraws that tab (once per frame) if it is the one shown, `changed()` the
 * one shown, `changed('memory')` the memory line.
 */
export class DevtoolsPanel {
  #tab: DevtoolsTab = 'document';
  #frame = 0;
  readonly #doc: Document;
  readonly #tabStrip: HTMLElement;
  readonly #content: HTMLElement;
  readonly #tabs: Record<DevtoolsTab, Tab>;
  readonly #memory: MemoryLine;

  constructor(
    private readonly body: HTMLElement,
    options: DevtoolsPanelOptions,
  ) {
    const doc = (this.#doc = body.ownerDocument);
    this.#tabs = {
      document: new DocumentTab(doc, options.document, options.reveal),
      contributions: new ContributionsTab(doc, options.contributions),
      events: new EventsTab(doc, options.events),
      performance: new PerformanceTab(doc, options.measuring),
    };
    const root = element(doc, 'div', 'zwf-devtools');
    root.dataset.testid = 'zwf-devtools';
    this.#memory = new MemoryLine(doc, options.memory);
    root.append(this.#memory.element);
    this.#tabStrip = root.appendChild(element(doc, 'div', 'zwf-devtools__tabs'));
    this.#tabStrip.setAttribute('role', 'tablist');
    for (const tab of TABS) {
      const button = this.#tabStrip.appendChild(element(doc, 'button', 'zwf-devtools__tab', tab.label));
      button.setAttribute('role', 'tab');
      button.addEventListener('click', () => this.show(tab.id));
    }
    this.#content = root.appendChild(element(doc, 'div', 'zwf-devtools__content'));
    this.#content.setAttribute('role', 'tabpanel');
    body.append(root);
    this.show('document');
  }

  show(tab: DevtoolsTab): void {
    this.#tab = tab;
    TABS.forEach(({ id }, index) => this.#tabStrip.children[index].setAttribute('aria-selected', String(id === tab)));
    this.#content.replaceChildren(this.#tabs[tab].element);
    this.#tabs[tab].update();
  }

  changed(part: DevtoolsTab | 'memory' = this.#tab): void {
    if (part === 'memory') return this.#memory.update();
    if (part !== this.#tab || this.#frame) return;
    const view = this.#doc.defaultView;
    if (!view) return this.#tabs[part].update();
    this.#frame = view.requestAnimationFrame(() => {
      this.#frame = 0;
      this.#tabs[this.#tab].update();
    });
  }

  dispose(): void {
    if (this.#frame) this.#doc.defaultView?.cancelAnimationFrame(this.#frame);
    this.body.replaceChildren();
  }
}

export interface DevtoolsPanelOptions {
  readonly contributions: ContributionLog;
  readonly events: EventLog;
  readonly memory: EngineMemoryLog;
  readonly measuring: Measuring;
  document(): ShownDocument;
  /** Shows `range` of the shown file in its editor. */
  reveal(range: SourceRange): void;
}

export type DevtoolsTab = (typeof TABS)[number]['id'];

const TABS = [
  { id: 'document', label: 'Document' },
  { id: 'contributions', label: 'Contributions' },
  { id: 'events', label: 'Events' },
  { id: 'performance', label: 'Performance' },
] as const;
