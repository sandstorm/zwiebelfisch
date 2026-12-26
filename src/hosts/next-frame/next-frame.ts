/**
 * Calls `done` once the next frame of `view` is painted, with when the browser began it and when it was done
 * (`performance.now()`): in between it ran the frame's callbacks, style, layout and paint. For measuring, by:
 * - the devtools: a key until its frame
 * - the preview: what showing a compile's pages costs the browser
 */
export function measureNextFrame(view: Window, done: (began: number, painted: number) => void): void {
  view.requestAnimationFrame(() => {
    const began = performance.now();
    // a message posted before the paint arrives after it
    inNextTask(() => done(began, performance.now()));
  });
}

/** Calls `run` in a task right after this one (a timer may wait some ms). */
export function inNextTask(run: () => void): void {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    run();
  };
  port2.postMessage(null);
}
