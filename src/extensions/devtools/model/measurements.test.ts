// Tests for measurements.ts: the work of a keystroke, averages, statistics.
import { describe, expect, it } from 'vitest';
import type { Measurement, MeasurementName } from '../../../core/perf/perf';
import { averageWait, averageWork, MeasurementLog, milliseconds, summary } from './measurements';

let id = 0;
function measured(name: MeasurementName, start: number, duration: number, parent = 0): Measurement {
  return { id: ++id, parent, name, start, duration };
}

function logOf(...measurements: Measurement[]): MeasurementLog {
  const log = new MeasurementLog();
  for (const each of measurements) log.add(each);
  return log;
}

describe('MeasurementLog', () => {
  it("splits a keystroke's work into each name's own time and the time with what is nested", () => {
    const transaction = measured('pm.transaction', 101, 10);
    const change = measured('document.change', 104, 6, transaction.id);
    const parses = [measured('text.parse', 105, 2, change.id), measured('text.parse', 107, 1, change.id)];
    const [key] = logOf(...parses, change, transaction, measured('type.visual', 100, 20)).keystrokes();
    expect(key).toMatchObject({ name: 'type.visual', duration: 20 });
    expect(key.work).toEqual([
      { name: 'pm.transaction', own: 4, total: 10, calls: 1 },
      { name: 'document.change', own: 3, total: 6, calls: 1 },
      { name: 'text.parse', own: 3, total: 3, calls: 2 },
    ]);
  });

  it('counts a span inside one of its own name once', () => {
    const outer = measured('document.change', 101, 10);
    const inner = measured('document.change', 102, 4, outer.id);
    const [key] = logOf(inner, outer, measured('type.visual', 100, 20)).keystrokes();
    expect(key.work).toEqual([{ name: 'document.change', own: 10, total: 10, calls: 2 }]);
  });

  it('gives work to the key it follows, none before a key, none of the worker', () => {
    const keys = logOf(
      measured('text.parse', 50, 1),
      measured('text.parse', 101, 1),
      measured('compile.worker', 102, 30),
      measured('text.parse', 111, 2),
      // drawn in the same frame: the first key's work ends where the second begins
      measured('type.visual', 100, 20),
      measured('type.visual', 110, 10),
    ).keystrokes();
    expect(keys.map(({ work }) => work.map(({ name, own }) => [name, own]))).toEqual([[['text.parse', 1]], [['text.parse', 2]]]);
    expect(averageWork(keys)).toEqual([{ name: 'text.parse', own: 1.5, total: 1.5, calls: 1 }]);
  });

  it('gives each key its own parts, also of two keys drawn in one frame; they are no work', () => {
    const first = measured('type.visual', 100, 20);
    const second = measured('type.visual', 110, 10);
    const parts = [measured('key.wait', 100, 1, first.id), measured('key.wait', 110, 2, second.id), measured('key.work', 112, 3, second.id)];
    const keys = logOf(first, second, ...parts).keystrokes();
    expect(keys.map((key) => key.parts.map(({ name, duration }) => [name, duration]))).toEqual([[['key.wait', 1]], [['key.wait', 2], ['key.work', 3]]]);
    expect(keys.flatMap(({ work }) => work)).toEqual([]);
  });

  it('tells what ran while a key waited: spans, frames painted, also begun before it; not what is nested', () => {
    const render = measured('preview.render', 95, 8);
    const key = measured('type.visual', 100, 20);
    const keys = logOf(
      render,
      measured('document.parse', 96, 6, render.id),
      measured('preview.paint', 103, 5),
      measured('compile.worker', 90, 100),
      measured('pm.transaction', 110, 3),
      key,
      measured('key.wait', 100, 10, key.id),
      measured('type.visual', 200, 5),
    ).keystrokes();
    expect(keys.map(({ waitedFor }) => waitedFor)).toEqual([[{ name: 'preview.paint', duration: 5 }, { name: 'preview.render', duration: 3 }], []]);
    expect(averageWait(keys)).toEqual([{ name: 'preview.paint', duration: 2.5, keys: 1 }, { name: 'preview.render', duration: 1.5, keys: 1 }]);
  });

  it('sums up every name, the most time first, and forgets when cleared but for the context', () => {
    const log = logOf(measured('text.parse', 0, 1), measured('text.parse', 1, 3), measured('compile.worker', 0, 50));
    expect(log.statistics().map(({ name, count, max }) => [name, count, max])).toEqual([['compile.worker', 1, 50], ['text.parse', 2, 3]]);
    const context = { start: 0, browser: 'b', documentCharacters: 1, files: 1, typstFiles: 1, pages: 1 };
    log.addContext(context);
    log.clear();
    expect(log.session).toEqual({ contexts: [context], measurements: [] });
  });
});

describe('summary', () => {
  it('gives count, sum, median, 95th percentile and maximum', () => {
    expect(summary(Array.from({ length: 100 }, (_, index) => 100 - index))).toEqual({ count: 100, total: 5050, median: 51, p95: 96, max: 100 });
  });
});

describe('milliseconds', () => {
  it('has a decimal below 100 ms', () => {
    expect([milliseconds(1.26), milliseconds(123.4)]).toEqual(['1.3 ms', '123 ms']);
  });
});
