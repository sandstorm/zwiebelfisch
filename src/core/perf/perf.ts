import { Disposable } from '../disposable/disposable';

/**
 * Where the widget's time goes: named spans of main-thread work, nested as they ran, and measurements taken elsewhere
 * (the engine worker, a keystroke until its frame). Used by:
 * - the code worth measuring, which wraps itself in `perf.span(name, …)`
 * - event emitters with a name, which measure each listener under its extension
 * - the devtools, which collect (`collect`) while the setting `devtools.measure` is on
 *
 * While no one collects, `span` only calls the function. Measurements hold names and numbers, never text or paths.
 * There is one per page (`perf`), as the browser's `performance`: with two widgets, both are measured.
 */
export class Perf {
  readonly #sinks = new Set<(measurement: Measurement) => void>();
  #nextId = 1;
  /** The span running now; 0: none. */
  #running = 0;
  #owner = 'widget';

  /** Whether anyone collects. */
  get enabled(): boolean {
    return this.#sinks.size > 0;
  }

  /** Calls `run`, measured as `name` inside the span running now; its result. */
  span<T>(name: MeasurementName, run: () => T): T {
    if (!this.enabled) return run();
    const parent = this.#running;
    const id = this.#nextId++;
    const start = performance.now();
    this.#running = id;
    try {
      return run();
    } finally {
      this.#running = parent;
      this.#tell({ id, parent, name, start, duration: performance.now() - start });
    }
  }

  /**
   * Adds what was measured elsewhere: `duration` ms from `start` (`performance.now()`), as a part of measurement
   * `parent` (0: of none). Its id.
   */
  record(name: MeasurementName, start: number, duration: number, parent = 0): number {
    const id = this.#nextId++;
    this.#tell({ id, parent, name, start, duration });
    return id;
  }

  /** Gives `sink` every measurement from now on, a span once it ended (so after the spans inside it). */
  collect(sink: (measurement: Measurement) => void): Disposable {
    const entry = (measurement: Measurement) => sink(measurement);
    this.#sinks.add(entry);
    return new Disposable(() => this.#sinks.delete(entry));
  }

  /** On whose behalf code runs now: an extension's id, an editor's view type, else `widget`. */
  get owner(): string {
    return this.#owner;
  }

  /** Calls `run` on behalf of `owner`: who subscribes to an event meanwhile is measured under that name. */
  owned<T>(owner: string, run: () => T): T {
    const before = this.#owner;
    this.#owner = owner;
    try {
      return run();
    } finally {
      this.#owner = before;
    }
  }

  #tell(measurement: Measurement): void {
    for (const sink of this.#sinks) sink(measurement);
  }
}

/** The page's measurements. */
export const perf = new Perf();

/** Every measurement by name, with what it measures. A name exists once: here. */
export const MEASUREMENTS = {
  'type.visual': 'A key pressed in the Visual editor until the next frame is drawn',
  'type.source': 'A key pressed in the Source editor until the next frame is drawn',
  'key.wait': 'Of a key: until the browser hands it to the page (the page was busy)',
  'key.work': "Of a key: the page handles it, measured by a span or not",
  'key.idle': 'Of a key: handled, until the browser starts the next frame (idle, or other work)',
  'key.paint': 'Of a key: the browser lays out and paints the frame',
  'frame.blocked': 'A frame that took longer than 50 ms (told by the browser; Chromium only)',
  'pm.transaction': 'ProseMirror applies a change: every plugin, the page, the text',
  'pm.view': 'ProseMirror updates the page (DOM, decorations, plugin views)',
  'convert.changes': "Finding what a change in the Visual editor changes in the text (prints the document)",
  'convert.serialize': 'Printing the Visual editor\'s document as Typst',
  'convert.parse': 'Reading Typst as a document of the Visual editor',
  'convert.apply': "Comparing the document read with the Visual editor's",
  'document.change': 'Changing the text and telling everyone who listens',
  'document.parse': "Parsing a document's text for the tree its readers share",
  'text.parse': 'Parsing a text for one reader alone',
  'project.files': 'Collecting the files for a compile',
  'project.index': 'Reading changed files for a list of the project (labels, styles), once the typing pauses',
  'compile.post': 'Handing the files to the engine worker',
  'compile.roundtrip': 'A compile, from handing it over to its answer',
  'compile.worker': 'A compile inside the worker',
  'engine.files': 'Of a compile: the engine takes over the changed files',
  'engine.typst': 'Of a compile: Typst evaluates and lays out the document',
  'engine.svg': 'Of a compile: hashing the pages, drawing those the preview does not have as SVG',
  'engine.evict': 'Of a compile: dropping memoized results not used any more',
  'engine.json': "Of a compile: writing the new pages' SVG as JSON, copying it out of the wasm",
  'engine.parse': 'Of a compile: reading that JSON in the worker',
  'compile.receive': 'Copying an answer of the engine worker onto the page',
  'preview.render': "Showing a compile's pages",
  'preview.paint': "The browser lays out and paints the first frame with a compile's pages",
} as const;

/** A measurement's name: of `MEASUREMENTS`, or a listener's (`listener.<owner>.<event>`). */
export type MeasurementName = keyof typeof MEASUREMENTS | `listener.${string}`;

export interface Measurement {
  /** Unique on the page; not in order of start. */
  readonly id: number;
  /** The span it ran in, or the key or compile it is a part of; 0: none. */
  readonly parent: number;
  readonly name: MeasurementName;
  /** In ms, as `performance.now()`. */
  readonly start: number;
  readonly duration: number;
}
