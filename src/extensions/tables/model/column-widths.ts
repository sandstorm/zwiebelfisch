// What dragging the edge of a table's column makes of `columns: (..)`. Pure. See tables in ../tables.ts.

/** A column: its entry of `columns` (`auto`, `2fr`, `45mm`, any expression) and how wide it is (pt). */
export interface Column {
  readonly track: string;
  readonly width: number;
}

/**
 * `columns` with the right edge of the one at `index` moved by `delta` (pt), changing as few entries as possible: two
 * fractions share anew what they had together; beside a fraction the other column gets the width, as the fraction
 * fills the rest; else the column left of the edge does. A length keeps its unit, anything else becomes millimetres.
 */
export function resizeColumn(columns: readonly Column[], index: number, delta: number): Column[] {
  const [left, right] = [columns[index], columns[index + 1]];
  const next = [...columns];
  if (right && isFraction(left) && isFraction(right)) {
    [next[index], next[index + 1]] = shareAnew(left, right, delta);
    return next;
  }
  const isRight = right !== undefined && isFraction(left);
  const at = isRight ? index + 1 : index;
  const width = Math.max(MIN_WIDTH, columns[at].width + (isRight ? -delta : delta));
  next[at] = { track: lengthTrack(columns[at], width), width };
  return fillFractions(next, columns);
}

/** The length (pt) of `track` in text of `size` pt; null if it is none (`auto`, `1fr`, `30%`, an expression). */
export function trackLength(track: string, size: number): number | null {
  const { value, unit } = parseTrack(track);
  if (unit === 'em') return value * size;
  return unit in POINTS ? value * POINTS[unit] : null;
}

function shareAnew(left: Column, right: Column, delta: number): [Column, Column] {
  const width = left.width + right.width;
  const sum = parseTrack(left.track).value + parseTrack(right.track).value;
  const step = Math.min(STEPS.fr, sum / 20);
  const share = width > 0 ? (left.width + delta) / width : 0.5;
  const value = Math.min(Math.max(roundTo(share * sum, step), step), sum - step);
  const leftWidth = Math.min(Math.max(left.width + delta, 0), width);
  return [{ track: `${format(value)}fr`, width: leftWidth }, { track: `${format(sum - value)}fr`, width: width - leftWidth }];
}

/** `next` with its fractions as wide as they become beside the others, the table as wide as with `columns`. */
function fillFractions(next: Column[], columns: readonly Column[]): Column[] {
  const fractions = next.filter(isFraction);
  const total = columns.reduce((sum, { width }) => sum + width, 0);
  const free = total - next.reduce((sum, column) => sum + (isFraction(column) ? 0 : column.width), 0);
  const parts = fractions.reduce((sum, { track }) => sum + parseTrack(track).value, 0);
  // a column of unknown width: nothing to tell the rest from
  if (parts === 0 || columns.some(({ width }) => width <= 0)) return next;
  return next.map((column) => (isFraction(column) ? { ...column, width: Math.max(MIN_WIDTH, (free * parseTrack(column.track).value) / parts) } : column));
}

/** The entry of a column that was `column` and is to be `width` pt wide. */
function lengthTrack(column: Column, width: number): string {
  const { value, unit } = parseTrack(column.track);
  if (unit in POINTS) return `${format(roundTo(width / POINTS[unit], STEPS[unit]))}${unit}`;
  // relative to something else: in proportion
  if ((unit === 'em' || unit === '%') && value > 0 && column.width > 0) return `${format(Math.max(roundTo((value * width) / column.width, STEPS[unit]), STEPS[unit]))}${unit}`;
  return `${format(roundTo(width / POINTS.mm, STEPS.mm))}mm`;
}

function isFraction({ track }: Column): boolean {
  return parseTrack(track).unit === 'fr';
}

function parseTrack(track: string): { value: number; unit: string } {
  const [, value, unit] = /^(\d+(?:\.\d*)?|\.\d+)(pt|mm|cm|in|em|%|fr)$/.exec(track) ?? [null, '0', ''];
  return { value: Number(value), unit };
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function format(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** In pt: the units of a length that do not depend on the text. */
const POINTS: Readonly<Record<string, number>> = { pt: 1, mm: 72 / 25.4, cm: 720 / 25.4, in: 72 };
/** What is written is a multiple of these. */
const STEPS: Readonly<Record<string, number>> = { pt: 1, mm: 1, cm: 0.1, in: 0.05, em: 0.1, '%': 1, fr: 0.05 };
/** How narrow (pt) dragging makes a column. */
const MIN_WIDTH = 12;
