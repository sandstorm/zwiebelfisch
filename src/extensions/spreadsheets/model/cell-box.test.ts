// Tests for cell-box.ts.
import { expect, it } from 'vitest';
import { spanOn } from './cell-box';

const axis = (first = 1, frozen = 0) => ({ first, frozen, size: (index: number) => index * 10 });

it('says where cells are, in any direction and scrolled', () => {
  expect(spanOn(axis(), 1, 1)).toEqual({ start: 0, size: 10 });
  expect(spanOn(axis(), 3, 2)).toEqual({ start: 10, size: 50 });
  expect(spanOn(axis(3), 4, 4)).toEqual({ start: 30, size: 40 });
  // its start is scrolled out of view
  expect(spanOn(axis(3), 1, 3)).toEqual({ start: 0, size: 30 });
  expect(spanOn(axis(3), 1, 2)).toBeNull();
});

it('counts frozen cells and the line after them', () => {
  expect(spanOn(axis(5, 1), 1, 1)).toEqual({ start: 0, size: 10 });
  expect(spanOn(axis(5, 1), 5, 5)).toEqual({ start: 13, size: 50 });
  expect(spanOn(axis(5, 1), 2, 4)).toBeNull();
});

it('is quick for a whole column', () => {
  expect(spanOn(axis(), 1, 1_048_576)!.size).toBeGreaterThan(9000);
  expect(spanOn(axis(), 1_000_000, 1_000_000)).toBeNull();
});
