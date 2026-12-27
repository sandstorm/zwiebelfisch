// Tests for zoom.ts.
import { describe, expect, it } from 'vitest';
import { stepZoom, toZoom } from './zoom';

describe('stepZoom', () => {
  it('goes to the next step, also from between two, and stops at the ends', () => {
    expect([stepZoom(100, 1), stepZoom(100, -1), stepZoom(105, 1), stepZoom(105, -1)]).toEqual([110, 90, 110, 100]);
    expect([stepZoom(300, 1), stepZoom(50, -1)]).toEqual([300, 50]);
  });
});

describe('toZoom', () => {
  it('takes a kept zoom, and 100 for anything else', () => {
    expect([toZoom(125), toZoom(undefined), toZoom('125'), toZoom(0), toZoom(1e9)]).toEqual([125, 100, 100, 100, 100]);
  });
});
