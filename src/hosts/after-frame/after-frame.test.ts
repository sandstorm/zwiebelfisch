// @vitest-environment jsdom
// Tests for after-frame.ts.
import { describe, expect, it } from 'vitest';
import { afterFrame } from './after-frame';

describe('afterFrame', () => {
  it('runs later, in the order of the calls, and not what was called off', async () => {
    const ran: string[] = [];
    afterFrame(() => ran.push('first'));
    afterFrame(() => ran.push('called off')).dispose();
    const last = new Promise<void>((resolve) => afterFrame(resolve));
    expect(ran).toEqual([]);
    await last;
    expect(ran).toEqual(['first']);
  });
});
