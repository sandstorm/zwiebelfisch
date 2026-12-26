// What was measured while the setting `devtools.measure` was on, and what it says about typing. See devtools in ../devtools.ts.
import type { Measurement, MeasurementName } from '../../../core/perf/perf';

/**
 * The latest measurements (`KEPT`, older ones are dropped), with the project they were taken in:
 * - `statistics`: every name's count, median, 95th percentile and maximum
 * - `keystrokes`: each key pressed with the work done until its frame was drawn, by name
 * - `session`: all of it as JSON-like data, to compare two sessions; numbers only
 */
export class MeasurementLog {
  #measurements: Measurement[] = [];
  #contexts: MeasurementContext[] = [];

  add(measurement: Measurement): void {
    this.#measurements.push(measurement);
    // in chunks: dropping one per measurement would copy the list each time
    if (this.#measurements.length > KEPT * 1.25) this.#measurements = this.#measurements.slice(-KEPT);
  }

  /** What is measured from now on is measured in `context`. */
  addContext(context: MeasurementContext): void {
    this.#contexts.push(context);
  }

  /** Drops the measurements; the latest context stays: it still holds. */
  clear(): void {
    this.#measurements = [];
    this.#contexts = this.#contexts.slice(-1);
  }

  get size(): number {
    return this.#measurements.length;
  }

  get session(): Session {
    return { contexts: this.#contexts, measurements: this.#measurements };
  }

  /** By name, the most time in all first. */
  statistics(): Statistics[] {
    const durations = new Map<MeasurementName, number[]>();
    for (const { name, duration } of this.#measurements) {
      const of = durations.get(name);
      if (of) of.push(duration);
      else durations.set(name, [duration]);
    }
    const all = [...durations].map(([name, of]) => ({ name, ...summary(of) }));
    return all.sort((a, b) => b.total - a.total);
  }

  /** The keys pressed, oldest first. A key's work ends where the next key's begins, when that came before its frame. */
  keystrokes(): Keystroke[] {
    const byStart = [...this.#measurements].sort((a, b) => a.start - b.start);
    const keys = byStart.filter(isKeystroke);
    const spans = byStart.filter(isSpan);
    const parts = new Map<number, Measurement[]>(keys.map(({ id }) => [id, []]));
    for (const part of byStart.filter(isPart)) parts.get(part.parent)?.push(part);
    const nested = new Map<number, number>();
    for (const { parent, duration } of spans) nested.set(parent, (nested.get(parent) ?? 0) + duration);
    let next = 0;
    return keys.map((key, index) => {
      const end = Math.min(key.start + key.duration, keys[index + 1]?.start ?? Infinity);
      while (next < spans.length && spans[next].start < key.start) next++;
      const first = next;
      while (next < spans.length && spans[next].start < end) next++;
      return { name: key.name, start: key.start, duration: key.duration, parts: parts.get(key.id)!, work: workOf(spans.slice(first, next), nested) };
    });
  }
}

/** The work of `keystrokes` by name as the average per keystroke, the most own time first. */
export function averageWork(keystrokes: readonly Keystroke[]): Work[] {
  const sums = new Map<MeasurementName, Work>();
  for (const { work } of keystrokes) for (const each of work) addWork(sums, each);
  const count = keystrokes.length;
  return sorted([...sums.values()].map(({ name, own, total, calls }) => ({ name, own: own / count, total: total / count, calls: calls / count })));
}

/** Count, sum and distribution of `durations` (at least one). */
export function summary(durations: readonly number[]): Summary {
  const ascending = [...durations].sort((a, b) => a - b);
  const at = (share: number) => ascending[Math.min(ascending.length - 1, Math.floor(share * ascending.length))];
  return { count: ascending.length, total: ascending.reduce((sum, each) => sum + each, 0), median: at(0.5), p95: at(0.95), max: ascending[ascending.length - 1] };
}

/** `12.3 ms`; from 100 ms on without decimals. */
export function milliseconds(ms: number): string {
  return `${ms >= 100 ? Math.round(ms) : ms.toFixed(1)} ms`;
}

export interface Summary {
  readonly count: number;
  readonly total: number;
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

export interface Statistics extends Summary {
  readonly name: MeasurementName;
}

/** A key pressed: which editor (`type.visual`), how long until its frame was drawn, and the measured work until then. */
export interface Keystroke {
  readonly name: MeasurementName;
  readonly start: number;
  readonly duration: number;
  /** What the time went by with, in order: waiting, handled, waiting for the frame, painted (`key.…`). */
  readonly parts: readonly Measurement[];
  readonly work: readonly Work[];
}

/** The spans of one name in a keystroke, in ms. */
export interface Work {
  readonly name: MeasurementName;
  /** Without the spans inside them. */
  readonly own: number;
  /** With them; a span inside one of its own name counts once. */
  readonly total: number;
  readonly calls: number;
}

/** Where measurements were taken: what a number depends on. */
export interface MeasurementContext {
  /** From when on, as the measurements' `start`. */
  readonly start: number;
  readonly browser: string;
  /** The shown file's length; 0: no Typst file. */
  readonly documentCharacters: number;
  readonly files: number;
  readonly typstFiles: number;
  readonly pages: number;
}

export interface Session {
  readonly contexts: readonly MeasurementContext[];
  readonly measurements: readonly Measurement[];
}

/** The work of `spans`, all of one keystroke, by name; `nested`: the time inside each span by its id. */
function workOf(spans: readonly Measurement[], nested: ReadonlyMap<number, number>): Work[] {
  const byId = new Map(spans.map((span) => [span.id, span]));
  const insideItsOwn = (span: Measurement) => {
    for (let outer = byId.get(span.parent); outer; outer = byId.get(outer.parent)) if (outer.name === span.name) return true;
    return false;
  };
  const sums = new Map<MeasurementName, Work>();
  for (const span of spans) {
    const own = Math.max(0, span.duration - (nested.get(span.id) ?? 0));
    addWork(sums, { name: span.name, own, total: insideItsOwn(span) ? 0 : span.duration, calls: 1 });
  }
  return sorted([...sums.values()]);
}

function addWork(sums: Map<MeasurementName, Work>, { name, own, total, calls }: Work): void {
  const sum = sums.get(name);
  sums.set(name, { name, own: own + (sum?.own ?? 0), total: total + (sum?.total ?? 0), calls: calls + (sum?.calls ?? 0) });
}

function sorted(work: Work[]): Work[] {
  return work.sort((a, b) => b.own - a.own);
}

function isKeystroke({ name }: Measurement): boolean {
  return name.startsWith('type.');
}

function isPart({ name }: Measurement): boolean {
  return name.startsWith('key.');
}

/** Whether it is work of the main thread: no wait, no other thread's. */
function isSpan({ name }: Measurement): boolean {
  return !/^(type|key)\./.test(name) && !ELSEWHERE.has(name);
}

const ELSEWHERE: ReadonlySet<MeasurementName> = new Set<MeasurementName>(['frame.blocked', 'compile.roundtrip', 'compile.worker']);

/** How many measurements are kept: some minutes of typing. */
const KEPT = 50_000;
