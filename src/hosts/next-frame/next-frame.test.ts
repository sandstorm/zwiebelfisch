// @vitest-environment jsdom
// Tests for next-frame.ts.
import { describe, expect, it } from 'vitest';
import { inNextTask, measureNextFrame } from './next-frame';

describe('measureNextFrame', () => {
  it('tells when the next frame began and was painted, after the callbacks of that frame', async () => {
    const asked = performance.now();
    const ran: string[] = [];
    const frame = new Promise<[number, number]>((resolve) =>
      measureNextFrame(window, (began, painted) => {
        ran.push('done');
        resolve([began, painted]);
      }),
    );
    requestAnimationFrame(() => ran.push('callback'));
    const [began, painted] = await frame;
    expect(ran).toEqual(['callback', 'done']);
    expect(began).toBeGreaterThanOrEqual(asked);
    expect(painted).toBeGreaterThanOrEqual(began);
  });
});

describe('inNextTask', () => {
  it('runs after this task and its microtasks', async () => {
    const ran: string[] = [];
    const task = new Promise<void>((resolve) => inNextTask(() => resolve(void ran.push('task'))));
    queueMicrotask(() => ran.push('microtask'));
    await task;
    expect(ran).toEqual(['microtask', 'task']);
  });
});
