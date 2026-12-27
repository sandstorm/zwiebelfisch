// Where cells are on IronCalc's grid, which draws them on a canvas. Pure. See OtherSelections in
// ../window/other-selections.ts.

/** The rows or the columns of the sheet shown, as the grid lays them out (px). */
export interface Axis {
  /** How many are frozen at the start. */
  readonly frozen: number;
  /** The first visible one after those (1-based). */
  readonly first: number;
  size(index: number): number;
}

/** Where `from` to `to` (1-based, in any direction) are along `axis`, from the first cell on; null: scrolled out of view. */
export function spanOn(axis: Axis, from: number, to: number): { start: number; size: number } | null {
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const frozenSize = axis.frozen > 0 ? sum(axis, 1, axis.frozen) + FROZEN_SEPARATOR : 0;
  const first = Math.max(axis.first, axis.frozen + 1);
  if (low > axis.frozen && high < first) return null;
  const start = low <= axis.frozen ? sum(axis, 1, low - 1) : frozenSize + sum(axis, first, low - 1);
  const end = high <= axis.frozen ? sum(axis, 1, high) : frozenSize + sum(axis, first, high);
  return start > MAX_LENGTH ? null : { start, size: end - start };
}

/** The size of `from` to `to` together, up to about `MAX_LENGTH`: a selected column has a million rows. */
function sum(axis: Axis, from: number, to: number): number {
  let length = 0;
  for (let index = from; index <= to && length <= MAX_LENGTH; index++) length += Math.round(axis.size(index));
  return length;
}

/** The line IronCalc draws after frozen rows and columns. */
const FROZEN_SEPARATOR = 3;
/** Longer than any window. */
const MAX_LENGTH = 10_000;
