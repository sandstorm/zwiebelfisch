// Tests for perf.ts: nesting, owners, nothing while no one collects.
import { describe, expect, it } from 'vitest';
import { EventEmitter } from '../event-emitter/event-emitter';
import { type Measurement, Perf, perf } from './perf';

describe('Perf', () => {
  it('tells each span once it ended, with the span it ran in', () => {
    const measured: Measurement[] = [];
    const own = new Perf();
    own.collect((measurement) => measured.push(measurement));
    const result = own.span('document.change', () => own.span('document.parse', () => 'tree'));
    expect(result).toBe('tree');
    const [inner, outer] = measured;
    expect([inner.name, outer.name]).toEqual(['document.parse', 'document.change']);
    expect(inner.parent).toBe(outer.id);
    expect(outer.parent).toBe(0);
    expect(outer.duration).toBeGreaterThanOrEqual(inner.duration);
  });

  it('measures a span that throws, and the next one is not inside it', () => {
    const measured: Measurement[] = [];
    const own = new Perf();
    own.collect((measurement) => measured.push(measurement));
    expect(() => own.span('document.change', () => { throw new Error('no'); })).toThrow('no');
    own.span('document.parse', () => {});
    expect(measured.map(({ parent }) => parent)).toEqual([0, 0]);
  });

  it('measures nothing while no one collects', () => {
    const measured: Measurement[] = [];
    const own = new Perf();
    own.collect((measurement) => measured.push(measurement)).dispose();
    expect(own.enabled).toBe(false);
    expect(own.span('document.change', () => 1)).toBe(1);
    own.record('compile.worker', 0, 5);
    expect(measured).toEqual([]);
  });
});

describe('listeners of a named event', () => {
  it('are measured under who subscribed, also when subscribed while another listener runs', () => {
    const names: string[] = [];
    const first = new EventEmitter<void>('first');
    const second = new EventEmitter<void>('second');
    perf.owned('labels', () => first.event(() => void second.event(() => {})));
    first.event(() => {});
    first.fire();
    const collecting = perf.collect(({ name }) => names.push(name));
    second.fire();
    first.fire();
    collecting.dispose();
    expect(names).toEqual(['listener.labels.second', 'listener.labels.first', 'listener.widget.first']);
  });
});
