// Reading `#table(..)` calls: which ones the Visual editor models as tables, their cells and how they are written.
// See tables in ../tables.ts.
import type { SyntaxNode } from '@lezer/common';
import type { Node } from '@tiptap/pm/model';
import { callArguments, children, hasOnlyArguments, isClosedContent, isEmbeddable, trailingContent, withHash, TypstNode } from '../../../core/typst-syntax/typst-syntax';
import type { TypstParseContext } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { NEW_TABLE, type CellLead, type CellWrap, type TableLayout, type TableStyle, type TrackSizes } from '../model/table-layout';

/**
 * `#table(columns: n, ..)` or `#table(columns: (auto, 1fr, ..), ..)` (or `table(..)` as a figure's body) whose
 * positional arguments fill the grid, as Typst places them row by row, optionally starting with a one-row
 * `table.header(..)`. A cell (see `tableCell`) is a content block `[..]`, a call around one (`z(1)[..]`), an
 * expression (`ms(18)`, `$x^2$`), which becomes a raw box in a cell of its own, or any of them in
 * `table.cell(colspan: n, rowspan: m, ..)`. Comments and blank lines between cells stay where they are.
 */
export function parseTable(p: TypstParseContext, call: SyntaxNode, sep: string | null): Node | null {
  const parsed = tableArgs(p, call);
  const grid = parsed && parsed.cells.length > 0 ? place(parsed.cells, parsed.columns) : null;
  if (!parsed || !grid || (parsed.headerCells !== 0 && grid.rows[0].length !== parsed.headerCells)) return null;
  const range = withHash(call);
  const style = tableStyle(p, range, parsed, grid.rows);
  if (!style) return null;
  const { schema, source } = p;
  const gaps: string[] = [];
  let pos: number = range.from;
  const cells = parsed.cells.map((cell, index) => {
    const { content, from, to } = cell.bare ? bareCell(p, cell.body) : p.blocks(cell.body);
    gaps.push(source.slice(pos, from));
    pos = to;
    const track = cell.colspan === 1 ? (style.tracks?.entries[grid.columnOf[index]] ?? null) : null;
    const attrs = { track, colspan: cell.colspan, rowspan: cell.rowspan, wrap: cell.wrap, cellArgs: cell.cellArgs, lead: cell.lead };
    return (index < parsed.headerCells ? schema.nodes.tableHeader : schema.nodes.tableCell).create(attrs, content);
  });
  gaps.push(source.slice(pos, range.to));
  const rows = grid.rows.map((row) => schema.nodes.tableRow.create(null, row.map((index) => cells[index])));
  const layout: TableLayout = {
    columns: parsed.columns,
    gaps,
    bare: parsed.cells.map((c) => c.bare),
    spans: parsed.cells.map((c) => [c.colspan, c.rowspan]),
    header: parsed.headerCells > 0,
    style,
  };
  return schema.nodes.table.create({ sep, layout }, rows);
}

/**
 * The arguments of a table call: `columns` (an integer or an array), other named arguments, comments and cells only
 * (see `tableCell`), the first of them optionally in a `table.header(..)`.
 */
function tableArgs(p: TypstParseContext, call: SyntaxNode): TableArgs | null {
  if (!hasOnlyArguments(call)) return null;
  const result: TableArgs = { columns: 0, columnsValue: null, named: [], cells: [], header: null, headerCells: 0 };
  let previous: SyntaxNode | null = null;
  for (const arg of callArguments(call).filter((a) => !isComment(a))) {
    if (!takeArg(p, arg, result, previous ? p.source.slice(previous.to, arg.from) : '')) return null;
    previous = arg;
  }
  return result.columns > 0 ? result : null;
}

/** Adds `arg`, after `before` (the source since the previous argument), to the table's arguments; false if it is none a modelled table has. */
function takeArg(p: TypstParseContext, arg: SyntaxNode, into: TableArgs, before: string): boolean {
  if (arg.name === TypstNode.Named) namedArg(p, arg, into);
  else if (!headerArg(p, arg, into)) {
    const cell = tableCell(p, arg);
    if (!cell) return false;
    // what comes before the first cell belongs to the head, which keeps it
    if (into.cells.length > 0 && (!ARG_SEP.test(before) || BLANK_LINE.test(before))) cell.lead = { source: before };
    into.cells.push(cell);
  }
  return true;
}

/** A line of nothing but spaces. */
const BLANK_LINE = /\n[ \t]*\n/;

interface TableArgs {
  columns: number;
  /** The `columns` integer or array. */
  columnsValue: SyntaxNode | null;
  /** Named arguments other than `columns`. */
  named: SyntaxNode[];
  /** The cells, the header's first. */
  cells: CellArg[];
  /** The `table.header(..)` call, if any, and how many of the cells are in it. */
  header: SyntaxNode | null;
  headerCells: number;
}

/** A cell as written: the whole argument, the node its content comes from, and what is written around that. */
interface CellArg {
  /** The argument: `[..]`, `z(1)[..]`, `table.cell(..)`, `ms(18)`. */
  arg: SyntaxNode;
  /** The content block whose blocks the cell holds, or the expression shown as a raw box (`bare`). */
  body: SyntaxNode;
  bare: boolean;
  colspan: number;
  rowspan: number;
  /** The calls between `table.cell(..)` (or the argument) and `body`. */
  wrap: CellWrap | null;
  /** `table.cell`'s arguments other than the spans and the body, as written (`breakable: false`, `..style`). */
  cellArgs: string[];
  /** The source since the previous argument, if more than a comma and spaces: with comments or a blank line. */
  lead: CellLead | null;
}

function namedArg(p: TypstParseContext, arg: SyntaxNode, into: TableArgs): void {
  const name = arg.getChild(TypstNode.Ident);
  const value = arg.lastChild;
  if (!name || p.text(name) !== 'columns') {
    into.named.push(arg);
  } else if (value?.name === TypstNode.Int || value?.name === TypstNode.Array) {
    into.columns = value.name === TypstNode.Int ? Number(p.text(value)) : (trackEntries(value)?.length ?? NaN);
    into.columnsValue = value;
  } else {
    into.columns = NaN;
  }
}

/** The entries of `(a, b, ..)`, at least one: no spread (`..xs`), no comments; null otherwise. */
function trackEntries(array: SyntaxNode): SyntaxNode[] | null {
  const parts = children(array).slice(1, -1);
  const entries = parts.filter((part) => part.name !== TypstNode.Comma && part.name !== TypstNode.Space);
  const plain = entries.every((entry) => entry.name !== TypstNode.Spread && !isComment(entry) && !entry.type.isError);
  return array.lastChild?.name === TypstNode.RightParen && entries.length > 0 && plain ? entries : null;
}

/** Takes a `table.header(..)` of cells before any other cell as the header cells. */
function headerArg(p: TypstParseContext, arg: SyntaxNode, into: TableArgs): boolean {
  if (calleeText(p, arg) !== 'table.header' || into.cells.length > 0) return false;
  // `table.header([a], [b])` or `table.header[a][b]`
  const trailing = trailingContent(arg);
  const cells = trailing ? [...callArguments(arg), ...trailing].map((part) => tableCell(p, part)) : [];
  if (cells.length === 0 || cells.some((c) => c === null || c.rowspan !== 1)) return false;
  into.cells.push(...(cells as CellArg[]));
  into.header = arg;
  into.headerCells = cells.length;
  return true;
}

/**
 * A cell argument: `table.cell(colspan: n, rowspan: m, ..)` with literal spans, no `x` / `y`, and a body, or a body
 * alone. A body is content (`[..]`, or calls around one: `z(1)[..]`, `text(..)[..]`) or an expression Typst reads the
 * same after a `#` in markup (`ms(18)`, `$x^2$`, `"text"`), which is `bare`. Other `table.*` elements (lines, a
 * footer) are not cells: the table stays raw.
 */
function tableCell(p: TypstParseContext, arg: SyntaxNode): CellArg | null {
  if (calleeText(p, arg) === 'table.cell') return spanCell(p, arg);
  if (/^table\s*\./.test(p.text(arg))) return null;
  const body = cellBody(p, arg);
  return body && { arg, ...body, colspan: 1, rowspan: 1, cellArgs: [], lead: null };
}

/** `table.cell(..)`: its spans, other arguments and body (trailing `[..]` or the last positional argument). */
function spanCell(p: TypstParseContext, call: SyntaxNode): CellArg | null {
  const parts = spanCellParts(call);
  const spans = parts && spanArgs(p, parts.args);
  const body = spans && cellBody(p, parts.body);
  return body && { arg: call, ...body, ...spans, lead: null };
}

/** The body of `table.cell(..)` (its one trailing `[..]`, else its one positional argument) and its other arguments. */
function spanCellParts(call: SyntaxNode): { body: SyntaxNode; args: SyntaxNode[] } | null {
  const trailing = trailingContent(call);
  if (!trailing || trailing.length > 1 || !hasClosedParens(call)) return null;
  const args = callArguments(call).filter((arg) => !isComment(arg));
  const positional = args.filter((arg) => arg.name !== TypstNode.Named && arg.name !== TypstNode.Spread);
  const body = trailing[0] ?? positional[0];
  return body && positional.length === 1 - trailing.length ? { body, args: args.filter((arg) => arg !== body) } : null;
}

/** The spans among `table.cell`'s arguments (literal, at least 1) and the others as written; null with `x` or `y`. */
function spanArgs(p: TypstParseContext, args: SyntaxNode[]): Pick<CellArg, 'colspan' | 'rowspan' | 'cellArgs'> | null {
  const result = { colspan: 1, rowspan: 1, cellArgs: [] as string[] };
  for (const arg of args) {
    const name = arg.name === TypstNode.Named ? p.text(arg.getChild(TypstNode.Ident) ?? arg) : '';
    if (name === 'x' || name === 'y') return null;
    if (name === 'colspan' || name === 'rowspan') result[name] = spanValue(p, arg);
    else result.cellArgs.push(p.text(arg));
  }
  return result.colspan >= 1 && result.rowspan >= 1 ? result : null;
}

/** The value of `colspan: n`, if a literal integer; else NaN. */
function spanValue(p: TypstParseContext, arg: SyntaxNode): number {
  return arg.lastChild?.name === TypstNode.Int ? Number(p.text(arg.lastChild)) : NaN;
}

/**
 * What a cell shows of `node`: the content of `[..]`, or of calls around one (`z(1)[..]`; a call's one trailing
 * block, else its last positional argument), with those calls as `wrap`; else `node` as a bare expression.
 */
function cellBody(p: TypstParseContext, node: SyntaxNode): Pick<CellArg, 'body' | 'bare' | 'wrap'> | null {
  if (isClosedContent(node)) return { body: node, bare: false, wrap: null };
  const src = p.text(node);
  if (node.name === TypstNode.ContentBlock || isComment(node)) return null;
  const content = node.name === TypstNode.FuncCall && !/^table\s*\./.test(src) ? wrappedContent(node) : null;
  if (content) return { body: content, bare: false, wrap: { open: p.source.slice(node.from, content.from), close: p.source.slice(content.to, node.to) } };
  return isEmbeddable(src) ? { body: node, bare: true, wrap: null } : null;
}

/** The content block `call` wraps: its one trailing `[..]`, or its last positional argument's, through nested calls. */
function wrappedContent(call: SyntaxNode): SyntaxNode | null {
  const trailing = trailingContent(call);
  if (!trailing || trailing.length > 1) return null;
  if (trailing.length === 1) return trailing[0];
  const last = callArguments(call).at(-1);
  if (!last || !hasClosedParens(call)) return null;
  if (isClosedContent(last)) return last;
  return last.name === TypstNode.FuncCall ? wrappedContent(last) : null;
}

/** Whether `call` has parentheses, closed. */
function hasClosedParens(call: SyntaxNode): boolean {
  const args = call.getChild(TypstNode.Args);
  return args?.firstChild?.name === TypstNode.LeftParen && args.getChild(TypstNode.RightParen) !== null;
}

/** The callee of `node` as written, if it is a call: `table.cell`, `z`. */
function calleeText(p: TypstParseContext, node: SyntaxNode): string | null {
  return node.name === TypstNode.FuncCall && node.firstChild ? p.text(node.firstChild) : null;
}

function isComment(node: SyntaxNode): boolean {
  return /Comment/.test(node.name);
}

/**
 * Where Typst places `cells` in a grid of `columns`: row by row, each at the next free position, a span taking the
 * positions to its right and below. Null if a span does not fit its row, or the grid is not full: every row filled,
 * and every row has a cell starting in it.
 */
function place(cells: CellArg[], columns: number): { rows: number[][]; columnOf: number[] } | null {
  const taken: boolean[][] = [];
  const rows: number[][] = [];
  const columnOf: number[] = [];
  let row = 0;
  let column = 0;
  for (const [index, { colspan, rowspan }] of cells.entries()) {
    while (taken[row]?.[column]) [row, column] = column + 1 === columns ? [row + 1, 0] : [row, column + 1];
    if (column + colspan > columns || !take(taken, { row, column, colspan, rowspan })) return null;
    (rows[row] ??= []).push(index);
    columnOf.push(column);
    [row, column] = column + colspan === columns ? [row + 1, 0] : [row, column + colspan];
  }
  return isFull(taken, rows, columns) ? { rows, columnOf } : null;
}

/** Whether every position of the grid is taken and a cell starts in every row. */
function isFull(taken: boolean[][], rows: number[][], columns: number): boolean {
  // holes are free positions; `every` would skip them
  const filled = taken.every((r) => r.length === columns && Array.from(r).every(Boolean));
  return filled && rows.length === taken.length && Array.from(rows).every(Boolean);
}

/** Marks the positions a cell at `row`, `column` spans as taken; false if one already is. */
function take(taken: boolean[][], { row, column, colspan, rowspan }: { row: number; column: number; colspan: number; rowspan: number }): boolean {
  for (let r = row; r < row + rowspan; r++) {
    const line = (taken[r] ??= []);
    if (line.slice(column, column + colspan).some(Boolean)) return false;
    for (let c = column; c < column + colspan; c++) line[c] = true;
  }
  return true;
}

/**
 * How the table's rows are written: the source before the first row (with the `columns` value cut out), its track
 * sizes, the separators of its last rows, the header call's syntax and what follows the last row. Null if `columns`
 * comes after the first row.
 */
function tableStyle(p: TypstParseContext, call: { from: number; to: number }, parsed: TableArgs, grid: number[][]): TableStyle | null {
  const text = (from: number, to: number) => p.source.slice(from, to);
  const between = (a: SyntaxNode | undefined, b: SyntaxNode | undefined) => (a && b ? text(a.to, b.from) : null);
  const args = parsed.cells.map((c) => c.arg);
  const rows: SyntaxNode[][] = grid.map((row) => row.map((index) => args[index]));
  if (parsed.header) rows[0] = [parsed.header];
  const first = rows[0][0];
  const last = args.at(-1)!;
  const value = parsed.columnsValue!;
  if (value.to > first.from) return null;
  const lastRow = rows.at(-1)!;
  // a blank line is the cell's own (`lead`)
  const sepOf = (s: string | null, fallback: string) => (s !== null && ARG_SEP.test(s) && !BLANK_LINE.test(s) ? s : fallback);
  const cellSep = sepOf(lastRow === rows[0] && parsed.header ? null : between(lastRow[0], lastRow[1]), NEW_TABLE.cellSep);
  const indent = /\s*$/.exec(text(call.from, first.from))![0];
  const rowSep = sepOf(between(rows.at(-2)?.at(-1), lastRow[0]), indent.includes('\n') ? `,${indent}` : cellSep);
  return {
    head: [text(call.from, value.from), text(value.to, first.from)],
    tracks: value.name === TypstNode.Array ? trackSizes(text, value) : null,
    named: parsed.named.filter((n) => n.from > first.from && n.to <= last.from).map((n) => text(n.from, n.to)),
    cellSep,
    rowSep,
    header: parsed.header ? headerStyle(text, parsed.header, args.slice(0, parsed.headerCells), cellSep) : { ...NEW_TABLE.header, sep: cellSep },
    tail: text(last.to, call.to),
  };
}

/** Separators between table arguments: a comma and whitespace, nothing else (no comments). */
const ARG_SEP = /^\s*,\s*$/;

/**
 * How `columns: (..)` (an `Array` of plain entries, see `trackEntries`) is written. Between entries the array's first
 * separator, or after a single entry the line break before it, if any.
 */
function trackSizes(text: (from: number, to: number) => string, array: SyntaxNode): TrackSizes {
  const entries = trackEntries(array)!;
  const open = text(array.from, entries[0].from);
  const indent = /\s*$/.exec(open)![0];
  const sep = entries.length > 1 ? text(entries[0].to, entries[1].from) : indent.includes('\n') ? `,${indent}` : ', ';
  const close = text(entries.at(-1)!.to, array.to);
  return {
    source: text(array.from, array.to),
    entries: entries.map((entry) => text(entry.from, entry.to)),
    open,
    sep,
    close: entries.length === 1 ? close.replace(/^(\s*),/, '$1') : close,
  };
}

/** How a `table.header(..)` call is written around and between its `cells`. */
function headerStyle(text: (from: number, to: number) => string, call: SyntaxNode, cells: SyntaxNode[], cellSep: string): TableStyle['header'] {
  const sep = cells.length > 1 ? text(cells[0].to, cells[1].from) : cellSep;
  return {
    open: text(call.from, cells[0].from),
    // `table.header[a][b]` has no separators at all
    sep: sep === '' || ARG_SEP.test(sep) ? sep : cellSep,
    close: text(cells.at(-1)!.to, call.to),
  };
}

/** A cell written as an expression: a paragraph holding it as a raw box (code, without `#`). */
function bareCell(p: TypstParseContext, node: SyntaxNode): { content: Node[]; from: number; to: number } {
  const src = p.text(node);
  const atom = p.schema.nodes.rawInline.create({ src, code: true });
  const paragraph = p.textblock({ type: 'paragraph', attrs: { src } }, node.from, [{ node: atom, from: node.from, to: node.to }]);
  return { content: [paragraph], from: node.from, to: node.to };
}
