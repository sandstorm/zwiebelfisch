// What the document draws behind and around text, as CSS: the grounds of blocks, the fills and lines of tables. No DOM.
// See documentStyles in ../document-styles.ts.
import type { Area, Line, Sides, TextGround } from '../../../core/typst-engine/typst-engine';

/** Names the area a text stands on: texts with the same one stand on it together. '' for none. */
export function areaKey(ground: TextGround | null | undefined): string {
  if (!ground?.area) return '';
  const { left, top, right, bottom } = ground.area.bounds;
  return [ground.page, left, top, right, bottom].join(' ');
}

/** Whether the text stands on a color that shows. */
export function isFilled(ground: TextGround | null | undefined): boolean {
  return visibleFill(ground?.area) !== null;
}

/**
 * The CSS of the block that holds all the texts `grounds` of one area: its fill, frame and the space between them and
 * its edges (in em of `size`, the block's font size in pt), and `below` (pt), the space to the next block.
 */
export function areaCss(grounds: readonly TextGround[], size: number, below: number | null): string {
  const area = grounds[0].area!;
  const fill = visibleFill(area);
  const em = (length: number) => `${Math.round((Math.min(Math.max(length / size, MIN_PADDING), MAX_PADDING)) * 100) / 100}em`;
  const vertical = em(Math.min(...grounds.map(({ text }) => text.top)) - area.bounds.top);
  const horizontal = em(Math.min(...grounds.map(({ text }) => text.left)) - area.bounds.left);
  const sides = SIDES.map((side) => `border-${side}:${lineCss(area.frame[side]) ?? 'none'};`).join('');
  const margin = below === null ? '' : `margin-bottom:${Math.round((below / size) * 1000) / 1000}em;`;
  return `${GROUND}:${fill ? groundColor(fill) : 'none'};${sides}border-radius:${area.rounded ? '4px' : '0'};padding:${vertical} ${horizontal};${margin}`;
}

/** A table's cell: the grid lines it lies between (0-based), and what its text stands on (null: it has none). */
export interface Cell {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly ground: TextGround | null;
}

/**
 * The CSS of each cell of a table: its fill and lines. The nearest line beside a text is its cell's only if no other
 * cell's text comes first; a cell without text has the lines and, where all others agree, the fill of its row. A cell
 * of one column says how wide that is, in em of the text, `size` pt big.
 */
export function cellsCss(cells: readonly Cell[], size: number): string[] {
  const drawn = cells.filter((cell) => cell.ground);
  // nothing measured: the editor's own look
  if (drawn.length === 0) return cells.map(() => '');
  const { left, right } = drawn[0].ground!.columns ?? { left: [], right: null };
  const edges = [...left, right];
  return cells.map((cell) => {
    const [from, to] = [edges[cell.left], edges[cell.right]];
    const isMeasured = cell.right - cell.left === 1 && from != null && to != null;
    const width = isMeasured ? `--zwf-visual-column-width:${Math.round(((to - from) / size) * 1000) / 1000}em;` : '';
    const lines = SIDES.map((side) => cellLine(cell, side, drawn));
    const fill = cell.ground ? visibleFill(cell.ground.area) : rowFill(cell, drawn);
    const borders = SIDES.map((side, i) => `border-${side}:${lineCss(lines[i]) ?? NO_LINE};`).join('');
    return `${fill ? `${GROUND}:${groundColor(fill)};` : ''}${borders}${width}`;
  });
}

/** How bright a color is (0 to 1), and whether it has (almost) no hue. */
export function shownColor(color: string): { brightness: number; isGray: boolean } {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
  return { brightness: 0.299 * r + 0.587 * g + 0.114 * b, isGray: Math.max(r, g, b) - Math.min(r, g, b) < 0.06 };
}

/** The line at `side` of `cell`: next to its own text, else (an empty cell) to that of a cell in its row or column. */
function cellLine(cell: Cell, side: Side, drawn: readonly Cell[]): Line | null {
  const from = cell.ground ? cell : drawn.find((other) => other[side] === cell[side]);
  const line = from?.ground?.lines[side];
  return line && isOwnLine(line, from, side, drawn) ? line : null;
}

/** Whether `line`, the nearest at `side` of the text of `cell`, is the cell's: no other cell's text comes before it. */
function isOwnLine(line: Line, cell: Cell, side: Side, drawn: readonly Cell[]): boolean {
  const { page, text } = cell.ground!;
  const sign = side === 'bottom' || side === 'right' ? 1 : -1;
  const beyond = drawn.filter((other) => other.ground!.page === page && sign * other[OPPOSITE[side]] >= sign * cell[side]);
  const nearest = Math.min(...beyond.map((other) => sign * other.ground!.text[OPPOSITE[side]]));
  if (beyond.length > 0) return sign * line.at <= nearest + TOLERANCE;
  // the table's edge: not the line of something further away
  return !isVertical(side) || sign * (line.at - text[side]) <= MAX_EDGE;
}

/** The fill of the other cells of `cell`'s row, if they agree. */
function rowFill(cell: Cell, drawn: readonly Cell[]): string | null {
  const fills = new Set(drawn.filter(({ top }) => top === cell.top).map(({ ground }) => visibleFill(ground!.area)));
  return fills.size === 1 ? [...fills][0] : null;
}

/** Lines are drawn as thick as the document's, but never too thin to see. */
function lineCss(line: Line | null): string | null {
  if (!line) return null;
  const { brightness, isGray } = shownColor(line.color);
  const color = isGray && brightness < 0.3 ? 'currentColor' : `light-dark(${line.color}, oklch(from ${line.color} clamp(0.4, 1.1 - l, 0.7) c h))`;
  return `max(1px, ${Math.round(line.width * 100) / 100}pt) solid ${color}`;
}

/** The fill as a ground: dark in the dark, so that the text on it stays readable. */
function groundColor(fill: string): string {
  return `light-dark(${fill}, oklch(from ${fill} clamp(0.24, 1 - l, 0.45) c h))`;
}

/** White is the page's: no ground of its own. */
function visibleFill(area: Area | null | undefined): string | null {
  if (!area?.fill) return null;
  return shownColor(area.fill).brightness > 0.995 ? null : area.fill;
}

function isVertical(side: Side): boolean {
  return side === 'top' || side === 'bottom';
}

/** What the style sheet paints a block's or a cell's background with (a property, so that a selected cell's color wins). */
const GROUND = '--zwf-document-styles-ground';

type Side = keyof Sides<Line>;
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const OPPOSITE: Readonly<Record<Side, Side>> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };

/** Where a table draws no line: a hint of the cell, as word processors show it. */
const NO_LINE = '1px dotted var(--zwf-border)';
/** In em. */
const MIN_PADDING = 0.2;
const MAX_PADDING = 1.5;
/** How far (pt) a line may reach into a text's box: its ascenders and descenders are higher than its letters. */
const TOLERANCE = 3;
/** How far (pt) above or below its text a table's outer line may be. */
const MAX_EDGE = 40;
