// Dragging the edges of a table's columns in the Visual editor. See tables in ../tables.ts.
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type PluginView, type Transaction } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { resizeColumn, trackLength, type Column } from '../model/column-widths';
import { writtenEntries, type TableLayout } from '../model/table-layout';
import { columnTracks } from './table-printing';

/**
 * A handle on the edge between two columns under the pointer, and on the table's right edge: dragging it resizes the
 * column (see `resizeColumn` for what is written), a double click makes the column left of it fit its content (`auto`),
 * Escape cancels a drag. One undo step; only the `columns` argument changes. A column whose cells all span others has
 * no handle.
 *
 * The widths dragged stay shown after the drop until the table is changed again: the document's own arrive only with
 * the next compile.
 */
export function columnResizing(): Plugin {
  return new Plugin<Dragged | null>({
    key,
    state: { init: () => null, apply: (tr, dragged) => afterTransaction(tr, dragged) },
    props: { decorations: (state) => key.getState(state)?.decorations },
    view: (view) => new ColumnEdge(view),
  });
}

/** The widths shown while and after dragging an edge of the table at `table`. */
interface Dragged {
  readonly table: number;
  /** Of the table with these widths: another table does not have them. */
  readonly size: number;
  readonly tracks: readonly string[];
  readonly isDropped: boolean;
  readonly decorations: DecorationSet;
}

const key = new PluginKey<Dragged | null>('columnResizing');

function afterTransaction(tr: Transaction, dragged: Dragged | null): Dragged | null {
  const set = tr.getMeta(key) as { dragged: Dragged | null } | undefined;
  if (set) return set.dragged;
  if (!dragged || !tr.docChanged) return dragged;
  const table = tr.mapping.map(dragged.table);
  const node = tr.doc.nodeAt(table);
  const isSame = dragged.isDropped && node?.type.name === 'table' && node.nodeSize === dragged.size && String(tracksOf(node)) === String(dragged.tracks);
  return isSame ? { ...dragged, table, decorations: dragged.decorations.map(tr.mapping, tr.doc) } : null;
}

/** The right edge of a column of the table at `table`. */
interface Edge {
  readonly table: number;
  readonly column: number;
}

/** A drag: where it started, the columns then, and as dragged. `scale`: pt of the document per px. */
interface Drag {
  readonly x: number;
  readonly scale: number;
  readonly before: readonly Column[];
  readonly columns: readonly Column[];
}

class ColumnEdge implements PluginView {
  private readonly dom: HTMLElement;
  private edge: Edge | null = null;
  private drag: Drag | null = null;
  private readonly listeners: [EventTarget, string, (event: never) => void][];

  constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement('div');
    this.dom.className = 'zwf-tables__edge';
    this.dom.title = 'Drag to resize the column, double-click to fit its content';
    this.dom.hidden = true;
    // in the text column beside the editor's DOM, placed relative to it: it scrolls with the text
    view.dom.after(this.dom);
    this.listeners = [
      [view.dom, 'mousemove', (event: MouseEvent) => this.show(event)],
      [this.dom, 'mouseleave', () => this.drag || this.hide()],
      // the text keeps the focus and its selection
      [this.dom, 'mousedown', (event: MouseEvent) => event.preventDefault()],
      [this.dom, 'pointerdown', (event: PointerEvent) => this.start(event)],
      [this.dom, 'pointermove', (event: PointerEvent) => this.move(event)],
      [this.dom, 'pointerup', () => this.drop()],
      [this.dom, 'pointercancel', () => this.cancel()],
      [this.dom, 'dblclick', () => this.fit()],
      [doc, 'keydown', (event: KeyboardEvent) => event.key === 'Escape' && this.cancel()],
    ];
    for (const [target, type, listener] of this.listeners) target.addEventListener(type, listener as EventListener);
  }

  update(view: EditorView, previous: EditorState): void {
    if (view.state.doc === previous.doc) return;
    // the positions are stale; a drag ends with the edit of another
    this.drag = null;
    this.hide();
  }

  destroy(): void {
    for (const [target, type, listener] of this.listeners) target.removeEventListener(type, listener as EventListener);
    this.dom.remove();
  }

  /** Shows the handle if the pointer is near an edge; not while a button is down (text is being selected). */
  private show(event: MouseEvent): void {
    if (this.drag) return;
    this.edge = this.view.editable && event.buttons === 0 ? edgeAt(this.view, event) : null;
    if (this.edge) this.place(this.edge);
    else this.hide();
  }

  private place({ table, column }: Edge): void {
    const node = this.view.state.doc.nodeAt(table)!;
    const cell = domAt(this.view, singleCells(node, table).get(column)![0])?.getBoundingClientRect();
    const box = domAt(this.view, table)?.getBoundingClientRect();
    if (!cell || !box) return this.hide();
    const origin = this.dom.parentElement!.getBoundingClientRect();
    this.dom.style.left = `${cell.right - origin.left}px`;
    this.dom.style.top = `${box.top - origin.top}px`;
    this.dom.style.height = `${box.height}px`;
    this.dom.hidden = false;
  }

  private hide(): void {
    this.edge = null;
    this.dom.hidden = true;
  }

  private start(event: PointerEvent): void {
    if (!this.edge || event.button !== 0) return;
    this.dom.setPointerCapture?.(event.pointerId);
    const { columns, scale } = measure(this.view, this.edge.table);
    this.drag = { x: event.clientX, scale, before: columns, columns };
  }

  private move(event: PointerEvent): void {
    const { drag, edge } = this;
    if (!drag || !edge) return;
    // a click with an unsteady hand
    if (drag.columns === drag.before && Math.abs(event.clientX - drag.x) < MIN_MOVE) return;
    const columns = resizeColumn(drag.before, edge.column, (event.clientX - drag.x) * drag.scale);
    this.drag = { ...drag, columns };
    this.view.dispatch(this.view.state.tr.setMeta(key, { dragged: shownWidths(this.view, edge.table, columns, false) }));
    this.place(edge);
  }

  private drop(): void {
    const { drag, edge } = this;
    this.drag = null;
    // a click, the first of a double click perhaps
    if (!drag || !edge || drag.columns === drag.before) return;
    this.write(edge.table, drag.columns, shownWidths(this.view, edge.table, drag.columns, true));
  }

  private cancel(): void {
    if (!this.drag) return;
    this.drag = null;
    this.hide();
    this.view.dispatch(this.view.state.tr.setMeta(key, { dragged: null }));
  }

  private fit(): void {
    if (!this.edge) return;
    const { table, column } = this.edge;
    const columns = measure(this.view, table).columns.map((old, i) => (i === column ? { ...old, track: 'auto' } : old));
    this.write(table, columns, null);
  }

  /** Gives the cells of the table at `table` the entries of `columns` that differ from theirs. */
  private write(table: number, columns: readonly Column[], dragged: Dragged | null): void {
    const { state } = this.view;
    const node = state.doc.nodeAt(table)!;
    const before = tracksOf(node);
    const tr = state.tr;
    for (const [column, cells] of singleCells(node, table)) {
      if (columns[column].track !== before[column]) for (const pos of cells) tr.setNodeAttribute(pos, 'track', columns[column].track);
    }
    this.view.dispatch(tr.setMeta(key, { dragged: tr.docChanged ? dragged : null }));
  }
}

/** The edge of a column within `NEAR` px of the pointer, if it can be moved. */
function edgeAt(view: EditorView, event: MouseEvent): Edge | null {
  const dom = event.target instanceof Element ? event.target.closest('td, th') : null;
  if (!dom || !view.dom.contains(dom)) return null;
  const { left, right } = dom.getBoundingClientRect();
  const isRight = right - event.clientX <= NEAR;
  if (!isRight && event.clientX - left > NEAR) return null;
  const $pos = view.state.doc.resolve(view.posAtDOM(dom, 0));
  for (let depth = $pos.depth; depth > 1; depth--) {
    if ($pos.node(depth - 2).type.name !== 'table') continue;
    const [node, table] = [$pos.node(depth - 2), $pos.before(depth - 2)];
    const cell = TableMap.get(node).findCell($pos.before(depth) - table - 1);
    const column = (isRight ? cell.right : cell.left) - 1;
    return singleCells(node, table).has(column) ? { table, column } : null;
  }
  return null;
}

/**
 * The columns of the table at `pos`, as wide as in the document: as their length says, as they were dragged or
 * measured, else as drawn. A table wider than the editor is drawn narrower, so `scale` (pt per px) is the table's own.
 */
function measure(view: EditorView, pos: number): { columns: Column[]; scale: number } {
  const size = textSize(view);
  const ptPerPx = size / parseFloat(getComputedStyle(view.dom).fontSize);
  const node = view.state.doc.nodeAt(pos)!;
  const cells = singleCells(node, pos);
  let [document, drawn] = [0, 0];
  const columns = tracksOf(node).map((track, column) => {
    const dom = cells.has(column) ? domAt(view, cells.get(column)![0]) : null;
    if (!dom) return { track, width: 0 };
    const em = property(dom, '--zwf-tables-dragged') || property(dom, '--zwf-visual-column-width');
    const px = dom.getBoundingClientRect().width;
    const width = trackLength(track, size) ?? (em ? em * size : px * ptPerPx);
    document += width;
    drawn += px;
    return { track, width };
  });
  return { columns, scale: drawn > 0 ? document / drawn : ptPerPx };
}

/** Draws the table at `pos` with `columns`. */
function shownWidths(view: EditorView, pos: number, columns: readonly Column[], isDropped: boolean): Dragged {
  const { doc } = view.state;
  const node = doc.nodeAt(pos)!;
  const size = textSize(view);
  const decorations: Decoration[] = [];
  for (const [column, cells] of singleCells(node, pos)) {
    const { width } = columns[column];
    if (width <= 0) continue;
    const style = `--zwf-tables-dragged:${Math.round((width / size) * 1000) / 1000}em`;
    for (const cell of cells) decorations.push(Decoration.node(cell, cell + doc.nodeAt(cell)!.nodeSize, { style }));
  }
  return { table: pos, size: node.nodeSize, tracks: columns.map(({ track }) => track), isDropped, decorations: DecorationSet.create(doc, decorations) };
}

/** Per column of the table at `pos`: the positions of its cells that span no other. */
function singleCells(table: Node, pos: number): Map<number, number[]> {
  const map = TableMap.get(table);
  const cells = new Map<number, number[]>();
  for (const offset of new Set(map.map)) {
    const { left, right } = map.findCell(offset);
    if (right - left === 1) cells.set(left, [...(cells.get(left) ?? []), pos + 1 + offset]);
  }
  return cells;
}

/** The entries of `columns` the table is printed with; `auto` for those of a count. */
function tracksOf(table: Node): string[] {
  const layout: TableLayout | null = table.attrs.layout;
  return writtenEntries(layout?.style.tracks ?? null, columnTracks(table));
}

/** The size in the document (pt) that the editor's text stands for. */
function textSize(view: EditorView): number {
  return property(view.dom, '--zwf-visual-text-size') || DEFAULT_TEXT_SIZE;
}

/** The number a decoration gave `dom` as `name`; 0 for none. */
function property(dom: HTMLElement, name: string): number {
  return parseFloat(dom.style.getPropertyValue(name)) || 0;
}

function domAt(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom : null;
}

/** How near (px) the pointer has to be to an edge. */
const NEAR = 5;
/** How far (px) the pointer moves before it drags. */
const MIN_MOVE = 3;
/** As in Typst (pt): what the text stands for without the document's own styles. */
const DEFAULT_TEXT_SIZE = 11;
