// How the Visual editor shows text the way the compiled document sets it, as CSS. No DOM. See documentStyles in
// ../document-styles.ts.
import type { TextGround, TextStyle } from '../../../core/typst-engine/typst-engine';
import { areaKey, isFilled, shownColor } from './grounds';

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
  /** The font size of `root` in the document, in pt. */
  readonly size: number;
  /** Of each block. */
  readonly blocks: readonly string[];
  /** Below the area each block stands on, where the next one stands on another: the space (pt) to it, else null. */
  readonly below: readonly (number | null)[];
  /** Of a new block until the next compile: how the last one of its kind looks. */
  readonly kinds: ReadonlyMap<string, string>;
}

/**
 * The looks of `blocks`, whose text is set in `styles` (null: not drawn as text of its own). An approximation:
 * - A block without a style (new, empty, all bold) looks as the others of its kind.
 * - The space between two blocks is measured where both are on one page, else as between two others of these kinds.
 * Null when none has a style: the document does not draw this text.
 */
export function documentLooks(blocks: readonly TextBlock[], measured: readonly (TextStyle | null)[], grounds: readonly (TextGround | null)[] = []): Looks | null {
  const styles = measured.map((style) => (style?.emphasized ? { ...style, weight: 400, italic: false } : style));
  const body = bodyStyle(blocks, styles);
  if (!body) return null;
  const leading = leadings(styles);
  const ofKind = new Map<string, TextStyle>();
  blocks.forEach(({ kind }, i) => {
    const style = styles[i];
    if (style) ofKind.set(kind, style);
  });
  const gaps = spaces(blocks, styles, grounds, leading);
  // whether the space after a block is outside of the area it stands on
  const leaves = blocks.map((_, i) => grounds[i]?.area != null && areaKey(grounds[i]) !== areaKey(grounds[i + 1]));
  const css = blocks.map(({ kind }, i) => {
    const style = styles[i] ?? ofKind.get(kind);
    return style ? blockCss(style, { body, leading: leading(style), above: gaps[i - 1] != null, below: leaves[i] ? 0 : (gaps[i] ?? null), filled: isFilled(grounds[i]) }) : '';
  });
  const kinds = new Map<string, string>();
  blocks.forEach(({ kind }, i) => {
    if (css[i]) kinds.set(kind, css[i]);
  });
  return { size: body.size, root: `${fontCss(body)}font-size:calc(${body.size}pt * var(--zwf-visual-zoom, 1));line-height:${round(leading(body))};--zwf-visual-text-size:${body.size};`, blocks: css, below: gaps.map((gap, i) => (leaves[i] ? gap : null)), kinds };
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
function spaces(blocks: readonly TextBlock[], styles: readonly (TextStyle | null)[], grounds: readonly (TextGround | null)[], leading: (style: TextStyle) => number): (number | null)[] {
  const between = new Map<string, number>();
  const pair = (i: number) => `${blocks[i].kind} ${blocks[i + 1].kind}`;
  const measured = blocks.map((_, i) => {
    const [style, next] = [styles[i], styles[i + 1]];
    if (!style || !next || !blocks[i + 1].follows) return null;
    const space = spaceBetween({ style, ground: grounds[i], leading: leading(style) }, { style: next, ground: grounds[i + 1], leading: leading(next) });
    if (space !== null) between.set(pair(i), space);
    return space;
  });
  return measured.map((space, i) => space ?? (blocks[i + 1]?.follows ? (between.get(pair(i)) ?? null) : null));
}

/** The space (pt) from where `above`, or the area it stands on, ends to where `below` or its area starts; null: not on one page. */
function spaceBetween(above: SetText, below: SetText): number | null {
  const [last, first] = [above.style.last, below.style.first];
  // higher up: in the next column
  if (last.page !== first.page || first.y <= last.y) return null;
  const isOneArea = areaKey(above.ground) === areaKey(below.ground);
  const start = (isOneArea ? undefined : below.ground?.area?.bounds.top) ?? first.y - (below.leading / 2 + BASELINE) * below.style.size;
  return spaceUpTo(start, above, isOneArea);
}

/** The space (pt) from where `above` ends (its area, unless the next text is on it, too) to `start`. */
function spaceUpTo(start: number, { style, ground, leading }: SetText, isOneArea: boolean): number | null {
  const end = (isOneArea ? undefined : ground?.area?.bounds.bottom) ?? style.last.y + (leading / 2 - BASELINE) * style.size;
  // more: something the editor does not show stands between (a floating figure)
  return start - end > MAX_SPACE * style.size ? null : Math.max(0, start - end);
}

/** A block's text as the document sets it. */
interface SetText {
  readonly style: TextStyle;
  readonly ground: TextGround | null;
  readonly leading: number;
}

function blockCss(style: TextStyle, { body, leading, above, below, filled }: BlockContext): string {
  const margins = (above ? 'margin-top:0;' : '') + (below === null ? '' : `margin-bottom:${round(below / style.size)}em;`);
  return `${fontCss(style, filled)}font-size:${round(style.size / body.size)}em;line-height:${round(leading)};${margins}`;
}

/** What of its surroundings a block's look depends on. */
interface BlockContext {
  readonly body: TextStyle;
  readonly leading: number;
  /** Whether the space above it is the block's before it. */
  readonly above: boolean;
  /** The space (pt) below it; null: the editor's own. */
  readonly below: number | null;
  /** Whether it stands on a colored ground. */
  readonly filled: boolean;
}

function fontCss({ family, weight, italic, fill }: TextStyle, filled = false): string {
  return `font-family:"${browserFamily(family).replace(/["\\]/g, '')}","${family.replace(/["\\]/g, '')}",Georgia,serif;font-weight:${weight};font-style:${italic ? 'italic' : 'normal'};${colorCss(fill, filled)}`;
}

/** The text color `fill`, made lighter in the dark; none for (almost) black, the editor's own, and for white on no ground. */
function colorCss(fill: string | null, filled: boolean): string {
  if (!fill) return '';
  const { brightness, isGray } = shownColor(fill);
  if ((brightness > 0.85 && !filled) || (isGray && brightness < 0.3)) return '';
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
