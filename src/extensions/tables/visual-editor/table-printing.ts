// Printing an edited table: its source around unchanged cells, or re-printed in the style it was written in.
// See tables in ../tables.ts.
import type { Node } from '@tiptap/pm/model';
import { TableMap } from '@tiptap/pm/tables';
import { isEmbeddable } from '../../../core/typst-syntax/typst-syntax';
import type { TypstSerializeState } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { columnsSource, NEW_TABLE, sameEntries, type CellLead, type CellWrap, type TableLayout, type TableStyle } from '../model/table-layout';

/**
 * A table: its source around unchanged cell content while it still has the
 * parsed shape, so editing a cell changes just that cell; otherwise
 * re-printed in the style it was written in (see `TableStyle`; editor-made:
 * `#table(columns: n, [..], ..)`, one row per line), `columns` a count or
 * the track sizes its cells carry, the first row in `table.header(..)` if
 * its cells are header cells, each cell after its comments, in `table.cell(..)` if
 * it spans cells or was written in one, and in the calls it was written in.
 */
export function tableToTypst(out: TypstSerializeState, table: Node, pos: number): void {
  const rows: PlacedCell[][] = [];
  table.forEach((row, rowOffset) => {
    const cells: PlacedCell[] = [];
    row.forEach((cell, cellOffset) => cells.push({ cell, pos: pos + 1 + rowOffset + 1 + cellOffset }));
    rows.push(cells);
  });
  const layout: TableLayout | null = table.attrs.layout;
  const gaps = layout && hasShape(table, rows, layout) ? gapsWithColumns(layout, columnTracks(table)) : null;
  if (layout && gaps) return printInLayout(out, rows.flat(), { ...layout, gaps });
  const style = layout?.style ?? NEW_TABLE;
  out.hidden(style.head[0] + columnsSource(style.tracks, columnTracks(table)) + style.head[1]);
  const indent = /\s*$/.exec(style.head[1])![0] || ' ';
  const leads = new Set<CellLead>();
  for (const arg of style.named) out.hidden(`${arg},${indent}`);
  rows.forEach((row, r) => {
    const { open, sep, close } = r === 0 && isHeaderRow(row) ? headerSyntax(style, row) : { open: '', sep: style.cellSep, close: '' };
    row.forEach((cell, i) => {
      printSeparator(out, cell, r === 0 && i === 0 ? null : i === 0 ? style.rowSep : sep, leads);
      if (i === 0) out.hidden(open);
      printNewCell(out, cell);
    });
    out.hidden(close);
  });
  out.hidden(style.tail);
}

/** A table cell and the document position it starts at. */
interface PlacedCell {
  cell: Node;
  pos: number;
}

/** Whether the table still has the cells, spans, number of columns and header its source `layout` was made for. */
function hasShape(table: Node, rows: PlacedCell[][], { columns, spans, header }: TableLayout): boolean {
  const cells = rows.flat();
  const sameSpans = cells.length === spans.length && cells.every(({ cell }, i) => cell.attrs.colspan === spans[i][0] && cell.attrs.rowspan === spans[i][1]);
  return sameSpans && TableMap.get(table).width === columns && isHeaderRow(rows[0]) === header;
}

/**
 * The source around the cells, with the `columns` of a table whose columns were resized; null if one of them is new, so
 * that the source around its cells is another's.
 */
function gapsWithColumns({ gaps, columns, style }: TableLayout, entries: (string | null)[]): string[] | null {
  if (sameEntries(entries, style.tracks)) return gaps;
  const before = style.head[0] + (style.tracks?.source ?? columns);
  if ((style.tracks && entries.includes(null)) || !gaps[0].startsWith(before)) return null;
  return [style.head[0] + columnsSource(style.tracks, entries) + gaps[0].slice(before.length), ...gaps.slice(1)];
}

/** A row of header cells only (Tiptap's header row). */
function isHeaderRow(row: PlacedCell[]): boolean {
  return row.every(({ cell }) => cell.type.name === 'tableHeader');
}

/**
 * Per column, the `columns` entry its cells of that column alone carry (`2fr`); null for a column made in the editor
 * or a count.
 */
export function columnTracks(table: Node): (string | null)[] {
  const map = TableMap.get(table);
  const tracks: (string | null)[] = Array.from({ length: map.width }, () => null);
  for (const pos of new Set(map.map)) {
    const { left, right } = map.findCell(pos);
    const track: string | null = table.nodeAt(pos)!.attrs.track;
    if (right - left === 1 && track !== null) tracks[left] ??= track;
  }
  return tracks;
}

/** The table's source around its cells, as parsed; only edited cells print anew. */
function printInLayout(out: TypstSerializeState, cells: PlacedCell[], { gaps, bare }: TableLayout): void {
  gaps.forEach((gap, i) => {
    // the part up to `]` closes the previous cell (bare cells have none), the rest opens the next one
    const close = i === 0 || bare[i - 1] ? 0 : gap.indexOf(']') + 1;
    out.closing(gap.slice(0, close));
    out.hidden(gap.slice(close));
    if (i < cells.length) printCell(out, cells[i], bare[i]);
  });
}

/**
 * What goes before a cell of a re-printed table: the source written there (comments, blank lines), once (`leads`: of
 * the cells printed, a split cell's too), else `sep`; before the first cell (`sep` null) no separator, the head ends
 * where it starts.
 */
function printSeparator(out: TypstSerializeState, { cell }: PlacedCell, sep: string | null, leads: Set<CellLead>): void {
  const lead: CellLead | null = cell.attrs.lead;
  const fresh = lead !== null && !leads.has(lead);
  if (lead) leads.add(lead);
  if (fresh) out.hidden(sep === null ? lead.source.replace(/^\s*,\s*/, '') : lead.source);
  else if (sep !== null) out.hidden(sep);
}

/**
 * A cell of a re-printed table: `table.cell(colspan: n, rowspan: m, ..as written)` around it if it spans cells or had
 * other arguments there, and its content in the calls it was written in (`z(1)[..]`).
 */
function printNewCell(out: TypstSerializeState, placed: PlacedCell): void {
  const { wrap } = placed.cell.attrs as { wrap: CellWrap | null };
  const args = cellCallArgs(placed.cell);
  // the content goes after the arguments when it is code or in calls, else in brackets after `table.cell(..)`
  const inside = wrap !== null || bareCode(placed.cell) !== null;
  if (args.length > 0) out.hidden(`table.cell(${args.join(', ')}${inside ? ', ' : ')'}`);
  if (wrap) {
    out.hidden(`${wrap.open}[`);
    out.blocks(placed.cell, placed.pos + 1, '\n\n');
    out.closing(`]${wrap.close}`);
  } else {
    printCell(out, placed, true);
  }
  if (args.length > 0 && inside) out.closing(')');
}

/** The arguments of a cell's `table.cell(..)`: its spans, then the others as written; none: no `table.cell`. */
function cellCallArgs(cell: Node): string[] {
  const { colspan, rowspan, cellArgs } = cell.attrs as { colspan: number; rowspan: number; cellArgs: string[] };
  const spans = [colspan > 1 ? `colspan: ${colspan}` : null, rowspan > 1 ? `rowspan: ${rowspan}` : null];
  return [...spans.filter((span) => span !== null), ...cellArgs];
}

/**
 * A cell's content. A cell holding just a code box prints its code, if
 * `bracketed` is set (its source has no brackets of its own) and the code is
 * still one expression; other cells print their blocks, in brackets if
 * `bracketed` (`[#ms(18) more]`).
 */
function printCell(out: TypstSerializeState, { cell, pos }: PlacedCell, bracketed: boolean): void {
  const code = bracketed ? bareCode(cell) : null;
  if (code) {
    out.shown(code.attrs.src, 'atom', pos + 2, pos + 3);
    return out.endBlock(pos + 3, false);
  }
  if (bracketed) out.hidden('[');
  out.blocks(cell, pos + 1, '\n\n');
  if (bracketed) out.closing(']');
}

/** The code box a cell consists of, if it can be printed as a bare expression. */
function bareCode(cell: Node): Node | null {
  const only = (node: Node | null) => (node?.childCount === 1 ? node.firstChild : null);
  const paragraph = only(cell);
  const atom = paragraph?.type.name === 'paragraph' && isPlain(paragraph) ? only(paragraph) : null;
  const isCode = atom?.type.name === 'rawInline' && atom.attrs.code && atom.marks.length === 0;
  return isCode && isEmbeddable(atom.attrs.src) ? atom : null;
}

/**
 * Whether `paragraph` prints just its content: no attribute another construct prints around it (alignment's
 * `justify`) differs from its default; source anchors and the label do not count.
 */
function isPlain(paragraph: Node): boolean {
  const defaults = paragraph.type.create().attrs;
  return Object.entries(paragraph.attrs).every(([key, value]) => SOURCE_ATTRS.has(key) || value === defaults[key]);
}

const SOURCE_ATTRS = new Set(['src', 'sep', 'label']);

/** `table.header(..)` around a header row, as written; the bracket form `table.header[a][b]` only if it holds no bare cells. */
function headerSyntax({ header }: TableStyle, row: PlacedCell[]): TableStyle['header'] {
  return header.open.endsWith('(') || !row.some(({ cell }) => bareCode(cell)) ? header : NEW_TABLE.header;
}
