// The devtools' measuring, switched by a setting. See devtools in ../devtools.ts.
import { Disposable } from '../../../core/disposable/disposable';
import { EventEmitter } from '../../../core/event-emitter/event-emitter';
import { perf } from '../../../core/perf/perf';
import type { ExtensionContext } from '../../../hosts/extension-host/extension-host';
import { MeasurementLog, milliseconds, summary } from '../model/measurements';
import { measureKeystrokes } from '../recording/keystrokes';
import { element } from './dom';
import type { Measuring } from './performance-tab';

/**
 * Measures (`perf`) into a log while the settings `devtools.measure` and `devtools.enabled` are on, with the status bar
 * item "Typing 95%: 12 ms" of the latest keys, which shows the results (`show`). `onDidChange` fires after new
 * measurements once nothing was measured for half a second: showing them while someone types would slow down the keys.
 */
export class SwitchedMeasuring implements Measuring {
  readonly log = new MeasurementLog();
  readonly #changed = new EventEmitter<void>();
  /** After measuring was switched on or off, and after new measurements. */
  readonly onDidChange = this.#changed.event;
  readonly #item: HTMLButtonElement;
  readonly #subscriptions: Disposable;
  #running: Disposable | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly context: ExtensionContext,
    show: () => void,
  ) {
    const { window, workspace } = context;
    this.#item = element(window.ownerDocument, 'button', 'zwf-devtools__typing');
    this.#item.dataset.testid = 'zwf-devtools-typing';
    this.#item.title = '95 of 100 keys are drawn within this time. Click: where the time goes';
    this.#item.addEventListener('click', show);
    this.#subscriptions = Disposable.from(
      window.registerStatusBarItem(this.#item, { alignment: 'right' }),
      workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('devtools')) this.#apply();
      }),
      window.onDidChangeActiveFile(() => this.#addContext()),
    );
    this.#apply();
  }

  get enabled(): boolean {
    return this.#running !== null;
  }

  setEnabled(enabled: boolean): void {
    void this.context.workspace.getConfiguration('devtools').update('measure', enabled);
  }

  dispose(): void {
    this.#subscriptions.dispose();
    this.#stop();
    this.#changed.dispose();
  }

  #apply(): void {
    const settings = this.context.workspace.getConfiguration('devtools');
    const on = settings.get('measure', false) && settings.get('enabled', true);
    if (on && !this.#running) this.#start();
    if (!on) this.#stop();
    this.#show();
    this.#changed.fire();
  }

  #start(): void {
    this.#running = Disposable.from(
      perf.collect((measurement) => {
        this.log.add(measurement);
        if (this.#timer) clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
          this.#timer = null;
          this.#show();
          this.#changed.fire();
        }, PAUSE_MS);
      }),
      measureKeystrokes(this.context.window.ownerDocument),
    );
    this.#addContext();
  }

  #stop(): void {
    this.#running?.dispose();
    this.#running = null;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #show(): void {
    this.#item.hidden = !this.enabled;
    if (!this.enabled) return;
    const latest = this.log.keystrokes().slice(-LATEST_KEYS).map(({ duration }) => duration);
    this.#item.textContent = latest.length === 0 ? 'Typing: –' : `Typing 95%: ${milliseconds(summary(latest).p95)}`;
  }

  #addContext(): void {
    if (!this.enabled) return;
    const { project, window, preview } = this.context;
    const paths = project.paths();
    this.log.addContext({
      start: performance.now(),
      browser: window.ownerDocument.defaultView?.navigator.userAgent ?? '',
      documentCharacters: project.document(window.activeFile)?.text.length ?? 0,
      files: paths.length,
      typstFiles: paths.filter((path) => project.document(path)).length,
      pages: preview.visiblePage.count,
    });
  }
}

/** How long nothing is measured before the results are shown. */
const PAUSE_MS = 500;

/** How many keys the status bar item speaks for. */
const LATEST_KEYS = 100;
