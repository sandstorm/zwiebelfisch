// Tests for tables with `table.cell(..)` spans, cells written in calls and comments between cells (table-parser.ts,
// table-printing.ts).
import type { Node } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state';
import { addRowAfter, CellSelection, deleteRow, mergeCells, splitCell } from '@tiptap/pm/tables';
import { describe, expect, it } from 'vitest';
import { serializeToTypst } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { after, edit, expectPreciseMap, parseTypst } from '../../../testing/testing';

/** The shape of a comparison table: group rows over all columns, spans, ratings around cell content, comments. */
const COMPARISON =
  '#table(\n' +
  '  columns: (20%, 1fr, 1fr, 1fr),\n' +
  '  table.header([Stack], [PHP], [Go], [Node]),\n' +
  '  table.cell(colspan: 4, ..group)[Architecture],\n' +
  '  [Pattern], table.cell(colspan: 2)[Live server rendering], [Hydration],\n' +
  '  // [Old], [x], [y], [z],\n' +
  '  table.cell(rowspan: 2, breakable: false)[State], z(1)[snapshot], table.cell(colspan: 2, z(-1)[app state]),\n' +
  '  table.cell(colspan: 3, text(style: "italic")[Example: a long note]),\n' +
  '  [Types], z(1)[runtime], z(2)[static], kp,\n' +
  ')\n';

const FIXTURES: Record<string, string> = {
  comparison: COMPARISON,
  rowspanLast: '#table(columns: 2, [a], table.cell(rowspan: 2)[b], [c])\n',
  bareInCell: '#table(columns: 3, table.cell(colspan: 2, kp), [a], [b], [c], [d])\n',
  spanHeader: '#table(columns: 3, table.header(table.cell(colspan: 2)[ab], [c]), [1], [2], [3])\n',
  blockComment: '#table(columns: 1, [a], /* old */ [b])\n',
  commentFirst: '#table(\n  columns: 1,\n  // the rows\n  [a],\n  [b], // last\n)\n',
  messmethoden: '#table(\n  columns: (22%, 1fr),\n  [*A*], [*B*],\n  // [c], [d],\n  [e], [f],\n)\n',
};

const RAW = [
  '#table(columns: 2, [a], table.cell(colspan: 2)[b], [c])',
  '#table(columns: 2, table.cell(rowspan: 2)[a], [b])',
  '#table(columns: 3, [a], [b], table.cell(rowspan: 2)[c])',
  '#table(columns: 3, [a], table.cell(rowspan: 2)[b], [c], [d])',
  '#table(columns: 2, table.cell(colspan: n)[a], [b])',
  '#table(columns: 2, table.cell(x: 1)[a], [b])',
  '#table(columns: 2, table.cell(colspan: 2)[a][b])',
  '#table(columns: 1, [a], table.header([b]))',
  '#table(columns: 1, table.header(table.cell(rowspan: 2)[a]), [b])',
];

/** Runs a table command with the cursor right after `text`, or with the cells from `text` to `to` selected. */
function command(doc: Node, text: string, run: Command, to?: string): Node {
  const state = EditorState.create({ doc });
  const cell = (s: string) => {
    const $pos = doc.resolve(after(doc, s));
    let depth = $pos.depth;
    while ($pos.node(depth).type.spec.tableRole !== 'cell') depth--;
    return $pos.before(depth);
  };
  const selection = to ? CellSelection.create(doc, cell(text), cell(to)) : TextSelection.create(doc, after(doc, text));
  const at = state.apply(state.tr.setSelection(selection));
  let next: Node | null = null;
  run(at, (tr) => (next = at.apply(tr).doc));
  if (!next) throw new Error('command did not apply');
  return next;
}

describe('tables with spans, calls around cells and comments', () => {
  describe('round-trip byte for byte, with a precise position map', () => {
    for (const [name, source] of Object.entries(FIXTURES)) {
      it(name, () => {
        const doc = parseTypst(source);
        expect(doc.child(0).type.name).toBe('table');
        expect(serializeToTypst(doc)).toBe(source);
        expectPreciseMap(doc);
      });
    }
  });

  it('places cells as Typst does: spans take the positions to their right and below', () => {
    const table = parseTypst(COMPARISON).child(0);
    expect(table.childCount).toBe(6);
    expect(table.child(1).child(0).attrs).toMatchObject({ colspan: 4, rowspan: 1, cellArgs: ['..group'] });
    expect(table.child(3).child(0).attrs).toMatchObject({ rowspan: 2, cellArgs: ['breakable: false'] });
    // the row below the rowspan holds one cell over the three columns right of it
    expect(table.child(4).childCount).toBe(1);
    expect(table.child(4).child(0).attrs.colspan).toBe(3);
    expect(table.child(3).child(1).attrs.track).toBe('1fr');
    expect(table.child(3).child(2).attrs.track).toBeNull();
  });

  it('keeps the calls around a cell as its `wrap`, its content editable', () => {
    const table = parseTypst(COMPARISON).child(0);
    const rating = table.child(3).child(1);
    expect(rating.attrs.wrap).toEqual({ open: 'z(1)', close: '' });
    expect(rating.textContent).toBe('snapshot');
    expect(table.child(3).child(2).attrs.wrap).toEqual({ open: 'z(-1)', close: '' });
    expect(table.child(4).child(0).attrs.wrap).toEqual({ open: 'text(style: "italic")', close: '' });
    expect(table.child(5).child(3).child(0).child(0).attrs.src).toBe('kp');
  });

  it('keeps tables it cannot place raw: spans that do not fit, computed spans, placed cells, a header in between', () => {
    for (const src of RAW) expect(parseTypst(src).child(0).type.name, src).toBe('rawBlock');
  });

  it('editing a cell in calls or a span changes only its content', () => {
    const doc = edit(parseTypst(COMPARISON), (s) => s.tr.insertText('!', after(s.doc, 'snapshot')));
    expect(serializeToTypst(doc)).toBe(COMPARISON.replace('z(1)[snapshot]', 'z(1)[snapshot!]'));
    expectPreciseMap(doc);
    const note = edit(parseTypst(COMPARISON), (s) => s.tr.insertText('!', after(s.doc, 'long note')));
    expect(serializeToTypst(note)).toBe(COMPARISON.replace('long note]', 'long note!]'));
    expectPreciseMap(note);
  });

  it('a re-printed table keeps spans, cell arguments, calls and comments', () => {
    const doc = command(parseTypst(COMPARISON), 'static', addRowAfter);
    expect(serializeToTypst(doc)).toBe(COMPARISON.replace('kp,\n)', 'kp,\n  [], [], [], [],\n)'));
    expectPreciseMap(doc);
  });

  it('comments go with the row after them', () => {
    const doc = command(parseTypst(FIXTURES.messmethoden), 'e', deleteRow);
    expect(serializeToTypst(doc)).toBe('#table(\n  columns: (22%, 1fr),\n  [*A*], [*B*],\n)\n');
  });

  it('merging cells writes `table.cell(colspan: ..)`; splitting it writes the cells again', () => {
    const source = '#table(columns: 3, [a], [b], [c], [d], [e], [f])\n';
    const merged = command(parseTypst(source), 'a', mergeCells, 'b');
    expect(serializeToTypst(merged)).toBe('#table(columns: 3, table.cell(colspan: 2)[a\n\nb], [c], [d], [e], [f])\n');
    expectPreciseMap(merged);
    const tall = command(parseTypst(source), 'c', mergeCells, 'f');
    expect(serializeToTypst(tall)).toBe('#table(columns: 3, [a], [b], table.cell(rowspan: 2)[c\n\nf], [d], [e])\n');
    const split = command(parseTypst(serializeToTypst(merged)), 'b', splitCell);
    expect(serializeToTypst(split)).toBe('#table(columns: 3, [a\n\nb], [], [c], [d], [e], [f])\n');
  });

  it('a split cell keeps its arguments and calls, a span in calls stays in `table.cell(.., z(..)[..])`', () => {
    const source = '#table(columns: 2, table.cell(colspan: 2, fill: red, z(1)[a]), [b], [c])\n';
    const split = command(parseTypst(source), 'a', splitCell);
    expect(serializeToTypst(split)).toBe('#table(columns: 2, table.cell(fill: red, z(1)[a]), table.cell(fill: red, z(1)[]), [b], [c])\n');
    expectPreciseMap(split);
  });

  it('the comments before a split cell print once', () => {
    const split = command(parseTypst('#table(columns: 2, [a], [b],\n  // c\n  table.cell(colspan: 2)[d])\n'), 'd', splitCell);
    expect(serializeToTypst(split)).toBe('#table(columns: 2, [a], [b],\n  // c\n  [d], [])\n');
  });

  it('a re-printed table keeps the blank lines between its rows', () => {
    const source = '#table(\n  columns: 2,\n  [a], [b],\n\n  [c], [d],\n)\n';
    const doc = command(parseTypst(source), 'd', addRowAfter);
    expect(serializeToTypst(doc)).toBe('#table(\n  columns: 2,\n  [a], [b],\n\n  [c], [d],\n  [], [],\n)\n');
    const first = command(parseTypst(source), 'a', deleteRow);
    expect(serializeToTypst(first)).toBe('#table(\n  columns: 2,\n  [c], [d],\n)\n');
  });
});
