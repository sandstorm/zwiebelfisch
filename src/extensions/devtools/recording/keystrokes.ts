// Measures what a user waits for: keys until their frame, and blocked frames. See devtools in ../devtools.ts.
import { Disposable } from '../../../core/disposable/disposable';
import { perf, type MeasurementName } from '../../../core/perf/perf';

/**
 * Records in `perf`, until disposed:
 * - each key that types or deletes in an editor of `doc`, from the press until its frame is drawn (`type.visual`, `type.source`),
 *   with its four parts: waiting, handled, waiting for the frame, painted (`key.…`)
 * - the frames the browser says were blocked for more than 50 ms (`frame.blocked`), where it tells (Chromium)
 */
export function measureKeystrokes(doc: Document): Disposable {
  const view = doc.defaultView;
  if (!view) return new Disposable(() => {});
  let pending: PressedKey | null = null;
  const onKeydown = (event: KeyboardEvent) => {
    const name = editorOf(event);
    if (!name || !types(event)) return;
    pending = new PressedKey(view, name, event.timeStamp);
  };
  // typing a character goes on after keydown, in events that may be tasks of their own
  const onInput = () => pending?.handledUntilHere();
  // before the editors handle it
  view.addEventListener('keydown', onKeydown, { capture: true });
  for (const type of INPUT_EVENTS) view.addEventListener(type, onInput, { capture: true });
  const blocked = observeBlockedFrames();
  return new Disposable(() => {
    view.removeEventListener('keydown', onKeydown, { capture: true });
    for (const type of INPUT_EVENTS) view.removeEventListener(type, onInput, { capture: true });
    blocked?.disconnect();
  });
}

const INPUT_EVENTS = ['keypress', 'beforeinput', 'input'] as const;

/** One key, from its `press` on (made while its keydown is told); records itself once its frame is painted. */
class PressedKey {
  readonly #begun = performance.now();
  /** When it was handled; null: not yet. */
  #handled: number | null = null;
  #drawing = false;

  constructor(view: Window, name: MeasurementName, press: number) {
    this.handledUntilHere();
    view.requestAnimationFrame((): void => {
      const drawing = performance.now();
      this.#drawing = true;
      // a message posted before the paint arrives after it
      inNextTask(() => this.#record(name, press, drawing));
    });
  }

  /** An event of this key is told now: it is handled once that task is over. */
  handledUntilHere(): void {
    inNextTask(() => {
      if (!this.#drawing) this.#handled = performance.now();
    });
  }

  #record(name: MeasurementName, press: number, drawing: number): void {
    const end = performance.now();
    // no message came through before the frame: handled right until it
    const handled = this.#handled ?? drawing;
    const key = perf.record(name, press, end - press);
    perf.record('key.wait', press, this.#begun - press, key);
    perf.record('key.work', this.#begun, handled - this.#begun, key);
    perf.record('key.idle', handled, drawing - handled, key);
    perf.record('key.paint', drawing, end - drawing, key);
  }
}

/** Calls `run` in a task right after this one (a timer may wait some ms). */
function inNextTask(run: () => void): void {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    run();
  };
  port2.postMessage(null);
}

/** Which editor `event` types in; a raw box's code is part of the Visual editor. The path sees into a shadow root. */
function editorOf(event: KeyboardEvent): 'type.visual' | 'type.source' | null {
  const within = (className: string) => event.composedPath().some((target) => (target as Partial<Element>).classList?.contains(className));
  if (within('ProseMirror')) return 'type.visual';
  return within('cm-editor') ? 'type.source' : null;
}

/** Whether `event` types or deletes text (no shortcut, no arrow key). */
function types({ key, ctrlKey, metaKey }: KeyboardEvent): boolean {
  return !ctrlKey && !metaKey && (key.length === 1 || key === 'Enter' || key === 'Backspace' || key === 'Delete');
}

function observeBlockedFrames(): PerformanceObserver | null {
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) return null;
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) perf.record('frame.blocked', startTime, duration);
  });
  observer.observe({ type: 'long-animation-frame' });
  return observer;
}
