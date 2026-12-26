// Numbered markers on an image: `annotated(image("shot.png", ..), (12%, 20%), ..)`, read and written as source text,
// and the Typst functions drawing them. See images in ../images.ts.
import type { SyntaxNode } from '@lezer/common';
import { SourceOffset, type TextChange } from '../../../core/typst-document/typst-document';
import { syntaxTree, TypstNode } from '../../../core/typst-syntax/typst-syntax';

/** A marker's place on the image: percent of the image's width (`x`) and height (`y`) from its top left corner. */
export interface Marker {
  readonly x: number;
  readonly y: number;
}

/** The function drawing an image with markers: `annotated(img, ..points)`; markers are numbered in argument order. */
export const ANNOTATED = 'annotated';

/**
 * Where the image call lies in an image box's source `src` (`#image(..)`, or `image(..)` as a figure's body):
 * - a plain call: all of `src`
 * - `annotated(image(..), (x%, y%), ..)`: its first argument, if every other argument is a marker
 * null for an `annotated(..)` call that is not one of these.
 */
export function imageCallRange(src: string): { from: number; to: number } | null {
  if (!ANNOTATED_CALL.test(src)) return { from: 0, to: src.length };
  const call = parseAnnotated(src);
  return call && call.image;
}

/** The markers on the image of `src`, in order; none for a plain image call (or one that is no image call). */
export function imageMarkers(src: string): Marker[] {
  return (ANNOTATED_CALL.test(src) ? parseAnnotated(src)?.markers : null) ?? [];
}

/**
 * `src` with exactly `markers` (positions rounded to whole percent): a plain call is wrapped in `annotated(..)`,
 * an annotated one keeps its image call and gets the new marker list, and without markers it is the image call
 * alone again. The `#` of a block stays in front. A source it cannot read is returned unchanged.
 */
export function withMarkers(src: string, markers: readonly Marker[]): string {
  const hash = src.startsWith('#') ? '#' : '';
  const list = markers.map(({ x, y }) => `, (${percent(x)}, ${percent(y)})`).join('');
  if (!ANNOTATED_CALL.test(src)) return markers.length === 0 ? src : `${hash}${ANNOTATED}(${src.slice(hash.length)}${list})`;
  const call = parseAnnotated(src);
  if (!call) return src;
  const image = src.slice(call.image.from, call.image.to);
  return markers.length === 0 ? hash + image : src.slice(0, call.image.to) + list + src.slice(call.lastEnd);
}

/** Where a new marker goes: the middle of the image, moved down and right past the markers already there. */
export function nextMarker(markers: readonly Marker[]): Marker {
  let spot: Marker = { x: 50, y: 50 };
  while (markers.some((m) => Math.abs(m.x - spot.x) < 4 && Math.abs(m.y - spot.y) < 4)) spot = { x: (spot.x + 8) % 100, y: (spot.y + 8) % 100 };
  return spot;
}

/**
 * The Typst functions drawing markers, as a project file declares them: `marker` (also an inline style for writing
 * `#marker[1]` in the text) and `annotated`.
 */
export const MARKER_FUNCTIONS = `/// A numbered marker, as on an annotated image.
/// @style inline Marker
#let marker(body) = box(baseline: 20%, circle(
  radius: 0.6em, inset: 0pt, fill: red, stroke: 0.1em + white,
  align(center + horizon, text(white, 0.7em, weight: "bold", body)),
))

/// An image with numbered markers: annotated(image("shot.png"), (12%, 20%), ..), each at x / y of the image's size.
#let ${ANNOTATED}(img, ..points) = layout(size => {
  let s = measure(box(img), width: size.width)
  box({
    img
    for (i, (x, y)) in points.pos().enumerate() {
      place(top + left, dx: x * s.width - 0.6em, dy: y * s.height - 0.6em, marker(str(i + 1)))
    }
  })
})
`;

/** Whether Typst `text` defines `annotated` (`#let annotated(..)`). */
export function definesAnnotated(text: string): boolean {
  return new RegExp(`^#let ${ANNOTATED}\\(`, 'm').test(text);
}

/** The change appending `MARKER_FUNCTIONS` to a file's `text` ('' for a new file), after a blank line. */
export function calculateMarkerFunctionsChange(text: string): TextChange {
  const lead = text === '' || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  const end = SourceOffset.of(text.length);
  return { from: end, to: end, insert: lead + MARKER_FUNCTIONS };
}

/** `annotated(` at the start, in markup or code form. */
const ANNOTATED_CALL = new RegExp(`^#?${ANNOTATED}\\(`);

/** One closed `annotated(image(..), (x%, y%), ..)` call: its image call, markers and where its last argument ends. */
function parseAnnotated(src: string): { image: { from: number; to: number }; markers: Marker[]; lastEnd: number } | null {
  // parsed in markup form; positions are reported in `src`'s own
  const offset = src.startsWith('#') ? 0 : 1;
  const source = offset ? `#${src}` : src;
  const [image, ...points] = closedCallArgs(source) ?? [];
  if (image?.name !== TypstNode.FuncCall || source.slice(image.from, image.firstChild!.to) !== 'image') return null;
  const markers = points.map((point) => markerOf(source, point));
  if (markers.some((m) => m === null)) return null;
  return { image: { from: image.from - offset, to: image.to - offset }, markers: markers as Marker[], lastEnd: (points.at(-1) ?? image).to - offset };
}

/** The arguments of the call `source` (markup form) is, if it is exactly one closed call. */
function closedCallArgs(source: string): SyntaxNode[] | null {
  const func = syntaxTree(source).topNode.getChild(TypstNode.FuncCall);
  const args = func?.getChild(TypstNode.Args);
  return func?.to === source.length && args?.lastChild?.name === TypstNode.RightParen ? argNodes(args) : null;
}

/** `(12%, 20.5%)`: a marker; null for anything else. */
function markerOf(source: string, node: SyntaxNode): Marker | null {
  const entries = node.name === TypstNode.Array && node.lastChild?.name === TypstNode.RightParen ? argNodes(node) : [];
  const values = entries.map((entry) => (entry.name === TypstNode.Numeric ? PERCENT.exec(source.slice(entry.from, entry.to)) : null));
  return values.length === 2 && values[0] && values[1] ? { x: Number(values[0][1]), y: Number(values[1][1]) } : null;
}

/** The entries between a node's parentheses, without spaces and commas. */
function argNodes(list: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let node = list.firstChild!.nextSibling; node && node.to < list.to; node = node.nextSibling) {
    if (node.name !== TypstNode.Space && node.name !== TypstNode.Comma) result.push(node);
  }
  return result;
}

const PERCENT = /^(\d+(?:\.\d+)?)%$/;

/** `12.4` → `12%`. */
function percent(value: number): string {
  return `${Math.round(Math.min(100, Math.max(0, value)))}%`;
}
