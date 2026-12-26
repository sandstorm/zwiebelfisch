import { Disposable } from '../../core/disposable/disposable';

/**
 * Calls `run` once the next frame is laid out and painted, for work nobody has to see before what they just did.
 * Used by:
 * - the labels and the styles (`ProjectIndex`), which read changed files after the key that changed them shows
 * - the devtools, to measure a key until its frame
 *
 * Calls run in the order they were made. Disposing the result calls it off. A page in the background draws no frames:
 * it runs when the page shows again.
 */
export function afterFrame(run: () => void): Disposable {
  let live = true;
  const done = () => {
    if (live) run();
  };
  requestAnimationFrame(() => afterPaint(done));
  return new Disposable(() => (live = false));
}

/** From inside an animation frame: a message posted before the paint arrives after it. */
function afterPaint(done: () => void): void {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    done();
  };
  port2.postMessage(null);
}
