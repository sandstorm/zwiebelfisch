// @vitest-environment jsdom
// Tests for column-resizing.ts: dragging the edges of columns, in a Visual editor with the other built-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TypstDocument } from '../../../core/typst-document/typst-document';
import { createVisualEditor } from '../../../testing/testing';

const MM = 72 / 25.4;
/** The editor's text is 11px big here and stands for 11pt: a px is a pt. Each cell is drawn 40 mm wide. */
const CELL = 40 * MM;

beforeEach(() => {
  // jsdom lays nothing out
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.matches('td, th')) return new DOMRect(0, 0, 500, 100);
    return new DOMRect((this as HTMLTableCellElement).cellIndex * CELL, 0, CELL * (this as HTMLTableCellElement).colSpan, 20);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(source: string) {
  const parent = document.body.appendChild(document.createElement('div'));
  const doc = new TypstDocument(source);
  createVisualEditor(parent, doc);
  parent.querySelector<HTMLElement>('.ProseMirror')!.style.fontSize = '11px';
  const cells = () => [...parent.querySelectorAll<HTMLTableCellElement>('td, th')];
  const handle = () => parent.querySelector<HTMLElement>('.zwf-tables__edge')!;
  const send = (target: EventTarget, type: string, x = 0) => target.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true }));
  /** Moves the pointer to the right edge of `cell`. */
  const hover = (cell: number) => send(cells()[cell], 'mousemove', cells()[cell].getBoundingClientRect().right - 2);
  const pull = (mm: number) => (send(handle(), 'pointerdown', 100), send(handle(), 'pointermove', 100 + mm * MM));
  const drag = (cell: number, mm: number) => (hover(cell), pull(mm), send(handle(), 'pointerup'));
  return { doc, cells, handle, send, hover, pull, drag };
}

describe('dragging the edge of a column', () => {
  it('writes the width into `columns` and leaves the rest of the source as it is', () => {
    const rest = ',\n  // the head\n  table.header[A][B][C],\n  [a],   [b], ms(18),\n)\n';
    const { doc, drag } = setup(`#table(\n  columns: (auto, 1fr, auto)${rest}`);
    drag(0, 5);
    expect(doc.text).toBe(`#table(\n  columns: (45mm, 1fr, auto)${rest}`);
    drag(1, 5);
    expect(doc.text).toBe(`#table(\n  columns: (45mm, 1fr, 35mm)${rest}`);
  });

  it('turns a count into an array', () => {
    const { doc, drag } = setup('#table(columns: 3, [a], [b], [c])\n');
    drag(0, 5);
    expect(doc.text).toBe('#table(columns: (45mm, auto, auto), [a], [b], [c])\n');
    const single = setup('#table(columns: 1, [a])\n');
    single.drag(0, 5);
    expect(single.doc.text).toBe('#table(columns: (45mm,), [a])\n');
  });

  it('shows the widths while dragging, writes nothing before the drop, and keeps showing them after it', () => {
    const { doc, cells, hover, pull, send, handle } = setup('#table(columns: (1fr, 1fr), [a], [b])\n');
    const width = () => parseFloat(cells()[0].style.getPropertyValue('--zwf-tables-dragged'));
    hover(0);
    pull(12);
    expect(width()).toBeCloseTo((52 * MM) / 11, 2);
    expect(doc.text).toContain('(1fr, 1fr)');
    send(handle(), 'pointerup');
    expect(doc.text).toContain('(1.3fr, 0.7fr)');
    expect(width()).toBeCloseTo((52 * MM) / 11, 2);
  });

  it('Escape cancels; a click changes nothing', () => {
    const { doc, cells, hover, pull, send, handle, drag } = setup('#table(columns: 2, [a], [b])\n');
    hover(0);
    pull(12);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    send(handle(), 'pointerup');
    expect(cells()[0].getAttribute('style') ?? '').not.toContain('dragged');
    drag(0, 0.5);
    expect(doc.text).toBe('#table(columns: 2, [a], [b])\n');
  });

  it('a double click makes the column fit its content', () => {
    const { doc, hover, send, handle } = setup('#table(columns: (45mm, 1fr), [a], [b])\n');
    hover(0);
    send(handle(), 'dblclick');
    expect(doc.text).toBe('#table(columns: (auto, 1fr), [a], [b])\n');
  });

  it('has a handle near an edge only, and none for a column all of whose cells span others', () => {
    const { cells, send, hover, handle } = setup('#table(columns: 3, table.cell(colspan: 2)[a], [b])\n');
    send(cells()[0], 'mousemove', 50);
    expect(handle().hidden).toBe(true);
    hover(0);
    expect(handle().hidden).toBe(true);
    hover(1);
    expect(handle().hidden).toBe(false);
  });
});

it('draws a column whose entry is a length as wide as it says', () => {
  const { cells } = setup('#table(columns: (22pt, 1fr, 2em), [a], [b], [c])\n');
  expect(cells().map((cell) => cell.style.getPropertyValue('--zwf-tables-track').trim())).toEqual(['calc(22em / var(--zwf-visual-text-size, 11))', '', '2em']);
});
