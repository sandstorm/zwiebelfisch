// The whitespace between two blocks of a printed document. See serializer.ts.
import type { Node } from '@tiptap/pm/model';
import type { TypstConversions } from './typst-conversions';

/**
 * The separator to print between `block` and its sibling `next`: `block`'s own `sep` (new blocks: `defaultSep`), or a
 * line break or blank line where Typst would otherwise read the two as one.
 *
 * `sep` is how the source separated `block` from what followed it when it was parsed. An edit may have put another block
 * there: splitting the paragraph before a list (one line break) leaves two paragraphs, which need a blank line. Blocks
 * that still follow each other as parsed keep it whatever it is, broken Typst included.
 */
export function separator(grammar: TypstConversions, block: Node, next: Node, defaultSep: string): string {
  const sep: string = block.attrs.sep ?? defaultSep;
  if (grammar.unchanged.areNeighbours(block, next) || isEmptyParagraph(block)) return sep;
  if (!standsAlone(grammar, block) && !standsAlone(grammar, next)) return BLANK_LINE.test(sep) ? sep : '\n\n';
  return sep.includes('\n') || startsOnSameLine(next) ? sep : '\n';
}

const BLANK_LINE = /\n\s*\n/;

function isEmptyParagraph(block: Node): boolean {
  return block.type.name === 'paragraph' && block.content.size === 0;
}

/** Whether `block` is a block without blank lines around it (a heading, a list, raw Typst starting with such a marker). */
function standsAlone(grammar: TypstConversions, block: Node): boolean {
  if (block.type.name === 'rawBlock') return BLOCK_MARKER.test(block.attrs.src);
  return grammar.standsAlone(block.type) || (block.firstChild?.isBlock === true && grammar.standsAlone(block.firstChild.type));
}

/** The start of a heading, a list, enum or term item. */
const BLOCK_MARKER = /^(=+|[-+/]|\d+\.)(\s|$)/;

/** Whether `block` may start on the line of a heading before it: with a label or a comment. */
function startsOnSameLine(block: Node): boolean {
  const src: unknown = block.isAtom ? block.attrs.src : block.firstChild?.attrs.src;
  return typeof src === 'string' && /^(<|\/[/*])/.test(src);
}
