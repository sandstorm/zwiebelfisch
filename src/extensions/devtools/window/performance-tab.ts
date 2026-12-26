// The devtools' Performance tab. See DevtoolsPanel in devtools-panel.ts.
import { MEASUREMENTS } from '../../../core/perf/perf';
import { averageWork, milliseconds, summary, type Keystroke, type MeasurementLog, type Work } from '../model/measurements';
import { element, type Tab } from './dom';

/**
 * What typing waits for: how long keys take until their frame, where that time goes on average, the slowest keys each
 * with its own work, and every measurement's numbers. Measuring is switched on here (the setting `devtools.measure`),
 * cleared, and saved as a file.
 */
export class PerformanceTab implements Tab {
  readonly element: HTMLElement;
  readonly #toggle: HTMLButtonElement;
  readonly #note: HTMLElement;
  readonly #results: HTMLElement;
  /** The slowest keys unfolded, by their start: they stay so when redrawn. */
  readonly #unfolded = new Set<number>();

  constructor(
    private readonly doc: Document,
    private readonly measuring: Measuring,
  ) {
    this.element = element(doc, 'div', 'zwf-devtools__performance');
    const bar = this.element.appendChild(element(doc, 'div', 'zwf-devtools__bar'));
    const button = (label: string, title: string, run: () => void) => {
      const created = bar.appendChild(element(doc, 'button', 'zwf-devtools__button', label));
      created.title = title;
      created.addEventListener('click', run);
      return created;
    };
    this.#toggle = button('Measure', 'Measures while you work (setting devtools.measure)', () => measuring.setEnabled(!measuring.enabled));
    button('Clear', 'Forgets what was measured', () => {
      measuring.log.clear();
      this.update();
    });
    button('Save as JSON', 'Saves every measurement, numbers only: no text and no file names', () => this.#save());
    this.#note = this.element.appendChild(element(doc, 'p', 'zwf-devtools__note'));
    this.#results = this.element.appendChild(element(doc, 'div', ''));
  }

  update(): void {
    const { enabled, log } = this.measuring;
    this.#toggle.setAttribute('aria-pressed', String(enabled));
    const keystrokes = log.keystrokes();
    this.#note.textContent = note(enabled, log.size, keystrokes.length);
    this.#results.replaceChildren(...(log.size === 0 ? [] : [...this.#typing(keystrokes), this.#everything()]));
  }

  #typing(keystrokes: readonly Keystroke[]): HTMLElement[] {
    if (keystrokes.length === 0) return [];
    const editors = EDITORS.flatMap(({ name, label }) => {
      const durations = keystrokes.filter((key) => key.name === name).map((key) => key.duration);
      if (durations.length === 0) return [];
      const { count, median, p95, max } = summary(durations);
      return [[label, String(count), ...[median, p95, max].map(milliseconds)]];
    });
    const slowest = [...keystrokes].sort((a, b) => b.duration - a.duration).slice(0, SLOWEST);
    return [
      this.#section('Key pressed until its frame', this.#table(['Editor', 'Keys', 'Median', '95%', 'Max'], editors)),
      this.#section('Where the time goes, per key', this.#work(averageWork(keystrokes))),
      this.#section('Slowest keys', ...slowest.map((key) => this.#keystroke(key))),
    ];
  }

  #keystroke(key: Keystroke): HTMLElement {
    const details = element(this.doc, 'details', 'zwf-devtools__fold');
    details.open = this.#unfolded.has(key.start);
    details.addEventListener('toggle', () => (details.open ? this.#unfolded.add(key.start) : this.#unfolded.delete(key.start)));
    const most = key.work[0] ? ` · most in ${key.work[0].name} (${milliseconds(key.work[0].own)})` : '';
    details.append(element(this.doc, 'summary', '', `${milliseconds(key.duration)}${most}`), this.#work(key.work));
    return details;
  }

  /** `work` by name; the time no span measured (the browser's layout and paint, waiting for the frame) is not in it. */
  #work(work: readonly Work[]): HTMLElement {
    return this.#table(
      ['What', 'Itself', 'With nested', 'Calls'],
      work.map(({ name, own, total, calls }) => [name, milliseconds(own), milliseconds(total), String(Math.round(calls * 10) / 10)]),
    );
  }

  #everything(): HTMLElement {
    const rows = this.measuring.log.statistics().map(({ name, count, median, p95, max }) => [name, String(count), ...[median, p95, max].map(milliseconds)]);
    return this.#section('Everything measured', this.#table(['What', 'Count', 'Median', '95%', 'Max'], rows));
  }

  #section(title: string, ...content: HTMLElement[]): HTMLElement {
    const section = element(this.doc, 'section', 'zwf-devtools__section');
    section.append(element(this.doc, 'h3', 'zwf-devtools__heading', title), ...content);
    return section;
  }

  /** A table whose first column names something, explained in its tooltip if it is a measurement; the others are numbers. */
  #table(head: readonly string[], rows: readonly (readonly string[])[]): HTMLElement {
    const table = element(this.doc, 'table', 'zwf-devtools__table');
    const header = table.createTHead().insertRow();
    for (const label of head) header.append(element(this.doc, 'th', '', label));
    const body = table.createTBody();
    for (const [name, ...numbers] of rows) {
      const row = body.insertRow();
      row.append(element(this.doc, 'td', 'zwf-devtools__point', name), ...numbers.map((text) => element(this.doc, 'td', '', text)));
      row.title = describe(name);
    }
    return table;
  }

  #save(): void {
    const link = this.doc.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(this.measuring.log.session)], { type: 'application/json' }));
    link.download = 'zwiebelfisch-performance.json';
    link.click();
    URL.revokeObjectURL(link.href);
  }
}

/** The measuring the tab shows and switches. */
export interface Measuring {
  readonly enabled: boolean;
  readonly log: MeasurementLog;
  setEnabled(enabled: boolean): void;
}

function note(enabled: boolean, measurements: number, keystrokes: number): string {
  if (enabled) return keystrokes === 0 ? 'Measuring: type in an editor.' : `Measuring: ${keystrokes} keys, ${measurements} measurements.`;
  return measurements === 0 ? 'Not measuring. Press "Measure", then type in an editor.' : `Stopped: ${keystrokes} keys, ${measurements} measurements.`;
}

/** What `name` measures: a measurement's own words, or whose listener of which event. */
function describe(name: string): string {
  const [kind, owner, ...event] = name.split('.');
  if (kind === 'listener') return `What ${owner} does on ${event.join('.')}`;
  return (MEASUREMENTS as Readonly<Record<string, string>>)[name] ?? '';
}

const EDITORS = [
  { name: 'type.visual', label: 'Visual' },
  { name: 'type.source', label: 'Source' },
] as const;

/** How many of the slowest keys are listed. */
const SLOWEST = 10;
