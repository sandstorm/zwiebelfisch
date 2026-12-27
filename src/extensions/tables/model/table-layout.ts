// How a table's source lies around its cells: what parsing records and printing keeps. See tables in ../tables.ts.

/** How a table's source lies around its cells, for printing it back. */
export interface TableLayout {
  columns: number;
  /** The source before, between and after the cells' content; one more than cells. */
  gaps: string[];
  /** Per cell: written bare, as an expression (`ms(18)`), so its gaps hold no brackets. */
  bare: boolean[];
  /** Per cell: its `[colspan, rowspan]`, 1 unless written in `table.cell(..)`. */
  spans: [number, number][];
  /** The first row is a `table.header(..)`. */
  header: boolean;
  /** How the rows are written, for re-printing the table once its shape changed. */
  style: TableStyle;
}

/**
 * The calls a cell's content is written in, `z(1)[` .. `]` or `text(fill: gray)[` .. `])` (inside a `table.cell`):
 * the source before the content's `[` and after its `]`.
 */
export interface CellWrap {
  open: string;
  close: string;
}

/**
 * The source between a cell and the argument before it, when it holds comments or a blank line (`,\n\n  // old\n  `).
 * The cells split from it share this object, and it prints once.
 */
export interface CellLead {
  source: string;
}

/** How a table's arguments are written: what a re-printed table keeps. */
export interface TableStyle {
  /** The source from the call to the first row, around the `columns` value. */
  head: [string, string];
  /** `columns` written as an array of track sizes; null for a count. */
  tracks: TrackSizes | null;
  /** Named arguments written between rows; re-printed after the head. */
  named: string[];
  /** Between the cells of a row and between rows, e.g. `, ` and `,\n  `. */
  cellSep: string;
  rowSep: string;
  /** Around and between the header row's cells. */
  header: { open: string; sep: string; close: string };
  /** After the last row: e.g. `,\n)`. */
  tail: string;
}

/**
 * `columns: (auto, 2fr, 1fr)`: one entry per column, any expression, kept as written. Every cell carries its
 * column's entry (its `track` attribute), so the entries follow the columns added and deleted in the editor.
 */
export interface TrackSizes {
  /** The array's source, printed while the columns still have `entries`. */
  source: string;
  entries: string[];
  /** Around and between the entries: `(`, `, `, `)`; without the comma a single entry needs (`(1fr,)`). */
  open: string;
  sep: string;
  close: string;
}

/** The style of a table made in the editor: `#table(\n  columns: n,\n  [..], [..],\n)`. */
export const NEW_TABLE: TableStyle = {
  head: ['#table(\n  columns: ', ',\n  '],
  tracks: null,
  named: [],
  cellSep: ', ',
  rowSep: ',\n  ',
  header: { open: 'table.header(', sep: ', ', close: ')' },
  tail: ',\n)',
};

/**
 * The `columns` value of columns with `entries` (their cells' `track`; null for a column added in the editor): the
 * count while none has an entry, or the array as written while the columns have its entries, or else the entries in the
 * array's style.
 */
export function columnsSource(tracks: TrackSizes | null, entries: (string | null)[]): string {
  if (!tracks && sameEntries(entries, null)) return String(entries.length);
  if (tracks && sameEntries(entries, tracks)) return tracks.source;
  const { open, sep, close: end } = tracks ?? { open: '(', sep: ', ', close: ')' };
  const written = writtenEntries(tracks, entries);
  // `(1fr)` would be `1fr` in parentheses, not an array
  const close = written.length === 1 && !end.trimStart().startsWith(',') ? `,${end}` : end;
  return open + written.join(sep) + close;
}

/**
 * `entries` as they are written: a column added to an array gets `1fr` if every other entry is a fraction (the columns
 * share the width; so does the new one), else `auto`, as those of a count are.
 */
export function writtenEntries(tracks: TrackSizes | null, entries: (string | null)[]): string[] {
  const added = tracks && entries.every((entry) => entry === null || FRACTION.test(entry)) ? '1fr' : 'auto';
  return entries.map((entry) => entry ?? added);
}

/** Whether columns with `entries` (their cells' `track`) are the ones `columns` was written for: all null for a count. */
export function sameEntries(entries: (string | null)[], tracks: TrackSizes | null): boolean {
  return entries.every((entry, i) => entry === (tracks ? tracks.entries[i] : null)) && (!tracks || entries.length === tracks.entries.length);
}

/** A fraction track size: `1fr`, `2.5fr`. */
const FRACTION = /^(\d+(\.\d*)?|\.\d+)fr$/;
