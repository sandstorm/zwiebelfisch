// Tests for grounds.ts.
import { describe, expect, it } from 'vitest';
import { PageIndex, Pt, type Line, type Sides, type TextGround } from '../../../core/typst-engine/typst-engine';
import { areaCss, cellsCss, type Cell } from './grounds';

const line = (at: number, color = '#ff0000'): Line => ({ at: Pt.of(at), width: Pt.of(1), color });
const bounds = (left: number, top: number, right: number, bottom: number) => ({ left: Pt.of(left), top: Pt.of(top), right: Pt.of(right), bottom: Pt.of(bottom) });
const NONE: Sides<Line> = { top: null, right: null, bottom: null, left: null };

/** A text 10 x 10 in the cell at `column`, `row` of a grid of 20 x 20 cells. */
function text(column: number, row: number, more: Partial<TextGround> = {}): TextGround {
  return { page: PageIndex.of(0), text: bounds(column * 20 + 5, row * 20 + 5, column * 20 + 15, row * 20 + 15), area: null, lines: NONE, columns: null, ...more };
}

function cell(column: number, row: number, ground: TextGround | null): Cell {
  return { left: column, top: row, right: column + 1, bottom: row + 1, ground };
}

describe('areaCss', () => {
  const area = { bounds: bounds(0, 0, 100, 30), fill: '#eeeeff', frame: { ...NONE, left: line(0) }, rounded: false };

  it('draws the fill, the sides of the frame that are there, the padding and the space below', () => {
    const css = areaCss([text(0, 0, { area })], 10, 5);
    expect(css).toContain('--zwf-document-styles-ground:light-dark(#eeeeff,');
    expect(css).toContain('border-left:max(1px, 1pt) solid light-dark(#ff0000,');
    expect(css).toContain('border-top:none');
    expect(css).toContain('padding:0.5em 0.5em');
    expect(css).toContain('margin-bottom:0.5em');
  });

  it('takes white for no ground', () => {
    expect(areaCss([text(0, 0, { area: { ...area, fill: '#ffffff' } })], 10, null)).toContain('--zwf-document-styles-ground:none');
  });
});

describe('cellsCss', () => {
  it("gives a line to the cells beside it only, not to one further away", () => {
    // a line under the first of three rows
    const rows = [0, 1, 2].map((row) => cell(0, row, text(0, row, { lines: { ...NONE, [row === 0 ? 'bottom' : 'top']: line(20) } })));
    const [first, second, third] = cellsCss(rows, 10);
    expect(first).toMatch(/border-bottom:max.*#ff0000/);
    expect(second).toMatch(/border-top:max.*#ff0000/);
    expect(third).toContain('border-top:1px dotted');
  });

  it("does not take a line far below the table for the table's", () => {
    expect(cellsCss([cell(0, 0, text(0, 0, { lines: { ...NONE, bottom: line(200) } }))], 10)[0]).toContain('border-bottom:1px dotted');
  });

  it("gives a cell without text the lines and the fill of its row", () => {
    const area = { bounds: bounds(0, 0, 20, 20), fill: '#001f3f', frame: NONE, rounded: false };
    const [, empty] = cellsCss([cell(0, 0, text(0, 0, { area, lines: { ...NONE, bottom: line(20) } })), cell(1, 0, null)], 10);
    expect(empty).toContain('--zwf-document-styles-ground:light-dark(#001f3f,');
    expect(empty).toMatch(/border-bottom:max/);
  });

  it('says how wide the column of a cell is, where it is known and the cell is in one only', () => {
    const columns = { left: [Pt.of(0), Pt.of(20), null], right: Pt.of(80) };
    const css = cellsCss([cell(0, 0, text(0, 0, { columns })), cell(1, 0, null), cell(2, 0, null), { ...cell(0, 1, null), right: 2 }], 10);
    expect(css.map((style) => /column-width:([^;]*)/.exec(style)?.[1])).toEqual(['2em', undefined, undefined, undefined]);
  });

  it('leaves a table alone of which nothing is drawn', () => {
    expect(cellsCss([cell(0, 0, null)], 10)).toEqual(['']);
  });
});
