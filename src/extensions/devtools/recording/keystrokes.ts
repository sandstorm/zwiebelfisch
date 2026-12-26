// Measures what a user waits for: keys until their frame, and blocked frames. See devtools in ../devtools.ts.
import { Disposable } from '../../../core/disposable/disposable';
import { perf } from '../../../core/perf/perf';

/**
 * Records in `perf`, until disposed:
 * - each key that types or deletes in an editor of `doc`, from the press until its frame is drawn (`type.visual`, `type.source`)
 * - the frames the browser says were blocked for more than 50 ms (`frame.blocked`), where it tells (Chromium)
 */
export function measureKeystrokes(doc: Document): Disposable {
  const view = doc.defaultView;
  if (!view) return new Disposable(() => {});
  const onKeydown = (event: KeyboardEvent) => {
    const name = editorOf(event);
    if (!name || !types(event)) return;
    const start = event.timeStamp;
    afterFrame(view, () => perf.record(name, start, performance.now() - start));
  };
  // before the editors handle it
  view.addEventListener('keydown', onKeydown, { capture: true });
  const blocked = observeBlockedFrames();
  return new Disposable(() => {
    view.removeEventListener('keydown', onKeydown, { capture: true });
    blocked?.disconnect();
  });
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

/** Calls `done` once the next frame is laid out and painted: a message posted before the paint arrives after it. */
function afterFrame(view: Window, done: () => void): void {
  view.requestAnimationFrame(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}

function observeBlockedFrames(): PerformanceObserver | null {
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) return null;
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) perf.record('frame.blocked', startTime, duration);
  });
  observer.observe({ type: 'long-animation-frame' });
  return observer;
}
