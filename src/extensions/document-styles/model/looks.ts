// How the Visual editor shows text the way the compiled document sets it, as CSS. No DOM. See documentStyles in
// ../document-styles.ts.
import type { TextStyle } from '../../../core/typst-engine/typst-engine';

/** A textblock of the Visual editor, in document order. */
export interface TextBlock {
  /** What it is, e.g. `doc/heading1`: blocks of one kind mostly look alike. */
  readonly kind: string;
  /** Whether the block before it is text too, with nothing drawn between them (a table, a picture). */
  readonly follows: boolean;
  /** How long its text is. */
  readonly length: number;
}

/** The CSS declarations of a document's text, sizes in em of `root`'s. */
export interface Looks {
  /** Of the whole text: the look most of it has, in its real size times `--zwf-visual-zoom`. */
  readonly root: string;
  /** Of each block. */
  readonly blocks: readonly string[];
  /** Of a new block until the next compile: how the last one of its kind looks. */
  readonly kinds: ReadonlyMap<string, string>;
}

/**
 * The looks of `blocks`, whose text is set in `styles` (null: not drawn as text of its own). An approximation:
 * - A block without a style (new, empty, all bold) looks as the others of its kind.
 * - The space between two blocks is measured where both are on one page, else as between two others of these kinds.
 * Null when none has a style: the document does not draw this text.
 */
export function documentLooks(blocks: readonly TextBlock[], styles: readonly (TextStyle | null)[]): Looks | null {
  const body = bodyStyle(blocks, styles);
  if (!body) return null;
  const leading = leadings(styles);
  const ofKind = new Map<string, TextStyle>();
  blocks.forEach(({ kind }, i) => {
    const style = styles[i];
    if (style) ofKind.set(kind, style);
  });
  const gaps = spaces(blocks, styles, leading);
  const css = blocks.map(({ kind }, i) => {
    const style = styles[i] ?? ofKind.get(kind);
    return style ? blockCss(style, { body, leading: leading(style), above: gaps[i - 1] != null, below: gaps[i] ?? null }) : '';
  });
  const kinds = new Map<string, string>();
  blocks.forEach(({ kind }, i) => {
    if (css[i]) kinds.set(kind, css[i]);
  });
  return { root: `${fontCss(body)}font-size:calc(${body.size}pt * var(--zwf-visual-zoom, 1));line-height:${round(leading(body))};`, blocks: css, kinds };
}

/** The name the browser knows `family` by: its own, so that the page's fonts and the document's never mix. */
export function browserFamily(family: string): string {
  return `zwf-document ${family}`;
}

/** The style most text of the paragraphs has, else most text at all. */
function bodyStyle(blocks: readonly TextBlock[], styles: readonly (TextStyle | null)[]): TextStyle | null {
  const used = new Map<string, { style: TextStyle; length: number }>();
  blocks.forEach(({ kind, length }, i) => {
    const style = styles[i];
    if (!style) return;
    const key = lookKey(style);
    const entry = used.get(key) ?? { style, length: 0 };
    // any paragraph counts more than all headings
    entry.length += kind.endsWith('/paragraph') ? length * PARAGRAPH_WEIGHT : length;
    used.set(key, entry);
  });
  return [...used.values()].reduce<{ style: TextStyle | null; length: number }>((most, entry) => (entry.length > most.length ? entry : most), { style: null, length: -1 }).style;
}

/** The line height (in em) of a style: as measured where a block of its look has several lines, else Typst's default. */
function leadings(styles: readonly (TextStyle | null)[]): (style: TextStyle) => number {
  const measured = new Map<string, number>();
  for (const style of styles) {
    if (!style?.pitch) continue;
    const leading = style.pitch / style.size;
    if (leading >= MIN_LEADING && leading <= MAX_LEADING) measured.set(lookKey(style), leading);
  }
  return (style) => measured.get(lookKey(style)) ?? DEFAULT_LEADING;
}

/** The space (pt) between the line boxes of each block and the next; null: not known, the editor's own space stays. */
function spaces(blocks: readonly TextBlock[], styles: readonly (TextStyle | null)[], leading: (style: TextStyle) => number): (number | null)[] {
  const between = new Map<string, number>();
  const pair = (i: number) => `${blocks[i].kind} ${blocks[i + 1].kind}`;
  const measured = blocks.map((_, i) => {
    const [style, next] = [styles[i], styles[i + 1]];
    if (!style || !next || !blocks[i + 1].follows || style.last.page !== next.first.page) return null;
    const distance = next.first.y - style.last.y;
    // the next column
    if (distance <= 0) return null;
    const space = Math.max(0, distance - (leading(style) / 2 - BASELINE) * style.size - (leading(next) / 2 + BASELINE) * next.size);
    // something the editor does not show stands between (a floating figure)
    if (space > MAX_SPACE * style.size) return null;
    between.set(pair(i), space);
    return space;
  });
  return measured.map((space, i) => space ?? (blocks[i + 1]?.follows ? (between.get(pair(i)) ?? null) : null));
}

function blockCss(style: TextStyle, { body, leading, above, below }: { body: TextStyle; leading: number; above: boolean; below: number | null }): string {
  const margins = (above ? 'margin-top:0;' : '') + (below === null ? '' : `margin-bottom:${round(below / style.size)}em;`);
  return `${fontCss(style)}font-size:${round(style.size / body.size)}em;line-height:${round(leading)};${margins}`;
}

function fontCss({ family, weight, italic, fill }: TextStyle): string {
  return `font-family:"${browserFamily(family).replace(/["\\]/g, '')}","${family.replace(/["\\]/g, '')}",Georgia,serif;font-weight:${weight};font-style:${italic ? 'italic' : 'normal'};${colorCss(fill)}`;
}

/** The text color `fill`, made lighter in the dark; none for (almost) black, which is the editor's own, and for what only shows on a colored ground. */
function colorCss(fill: string | null): string {
  if (!fill) return '';
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(fill.slice(at, at + 2), 16) / 255);
  const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
  const isGray = Math.max(r, g, b) - Math.min(r, g, b) < 0.06;
  if (brightness > 0.85 || (isGray && brightness < 0.3)) return '';
  return `color:light-dark(${fill}, oklch(from ${fill} max(l, 0.72) c h));`;
}

/** What two styles of one look have in common. */
function lookKey({ family, size, weight, italic, fill }: TextStyle): string {
  return [family, size, weight, italic, fill].join('|');
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const PARAGRAPH_WEIGHT = 1000;
/** Typst's: 0.65em between the lines, whose text is as high as a capital letter. */
const DEFAULT_LEADING = 1.3;
/** A line height beyond these is no text's (a formula in the line, the next column). */
const MIN_LEADING = 0.8;
const MAX_LEADING = 3;
/** More space than this (in em) is not between two blocks of text only. */
const MAX_SPACE = 6;
/** How far below the middle of its line box text stands, in em (about the same in all fonts). */
const BASELINE = 0.32;
