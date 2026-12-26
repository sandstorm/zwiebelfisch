// Page margins that leave room for margin notes (a drafting 0.2.2 workaround). See calculateMarginNoteChanges in
// add-margin-note.ts.
import type { SyntaxNode } from '@lezer/common';
import { SourceRange, type TextChange } from '../../../core/typst-document/typst-document';
import { children, syntaxTree, TypstNode, type TypstNodeName } from '../../../core/typst-syntax/typst-syntax';

/**
 * Page margins that `drafting` 0.2.2 can place notes in: it crashes on a page margin that is a single length, or a
 * uniform dictionary (`(rest: a)`, `(x: a, y: a)`), which Typst turns back into one.
 *
 * Every top-level `#set page(.., margin: m)` with such a literal `m` gets `margin: (right: R, rest: m)`: R = 4cm, or
 * 1cm more than `m` (whole cm) when `m` is an absolute length of 4cm or more. Margins written any other way are left
 * alone.
 */
export function calculatePageMarginChanges(text: string): TextChange[] {
  const changes: TextChange[] = [];
  for (let node = syntaxTree(text).topNode.firstChild; node; node = node.nextSibling) {
    const margin = node.name === TypstNode.SetRule && name(text, node) === 'page' ? namedArgument(text, node.getChild(TypstNode.Args), 'margin') : null;
    const uniform = margin ? uniformMargin(text, margin) : null;
    if (margin && uniform !== null) {
      changes.push({ ...SourceRange.of(margin), insert: `(right: ${rightMargin(text, uniform)}, rest: ${slice(text, uniform)})` });
    }
  }
  return changes;
}

/** The identifier naming `node` (a set rule's function, a named argument's key). */
function name(text: string, node: SyntaxNode): string {
  const ident = node.getChild(TypstNode.Ident);
  return ident ? slice(text, ident) : '';
}

function slice(text: string, node: SyntaxNode): string {
  return text.slice(node.from, node.to);
}

/** The value of the named argument `key` in `args`, if it is there. */
function namedArgument(text: string, args: SyntaxNode | null, key: string): SyntaxNode | null {
  const named = args?.getChildren(TypstNode.Named).find((arg) => name(text, arg) === key);
  return named ? argumentValue(named) : null;
}

function argumentValue(named: SyntaxNode): SyntaxNode | null {
  const value = named.lastChild;
  return value && value.name !== TypstNode.Colon && value.name !== TypstNode.Space ? value : null;
}

/** The value all four sides get, if `value` is a literal margin Typst reads as one length; else null. */
function uniformMargin(text: string, value: SyntaxNode): SyntaxNode | null {
  if (isLength(value)) return value;
  return value.name === TypstNode.Dict ? uniformDict(text, value) : null;
}

/** A length literal or a sum of them (`1.5cm`, `10%`, `1cm + 5%`). */
function isLength(node: SyntaxNode): boolean {
  if (node.name === TypstNode.Numeric) return true;
  if (node.name !== TypstNode.Binary) return false;
  const [left, op, right, ...rest] = children(node).filter((child) => child.name !== TypstNode.Space);
  return rest.length === 0 && (op?.name === TypstNode.Plus || op?.name === TypstNode.Minus) && isLength(left) && isLength(right);
}

/** What stands between the entries of a dictionary. */
const DICT_SYNTAX: ReadonlySet<string> = new Set<TypstNodeName>(['LeftParen', 'RightParen', 'Comma', 'Space']);

/** The one length a margin dictionary of side keys gives all four sides; null if it is not that. */
function uniformDict(text: string, dict: SyntaxNode): SyntaxNode | null {
  const entries = children(dict).filter((child) => !DICT_SYNTAX.has(child.name));
  const sides = new Set<string>();
  const values = new Set<string>();
  for (const entry of entries) {
    const covered = entry.name === TypstNode.Named ? SIDES[name(text, entry)] : undefined;
    const length = entry.name === TypstNode.Named ? argumentValue(entry) : null;
    if (!covered || !length || !isLength(length)) return null;
    covered.forEach((side) => sides.add(side));
    values.add(slice(text, length));
  }
  return sides.size === 4 && values.size === 1 ? argumentValue(entries[0]) : null;
}

/** The side keys of a margin dictionary and the sides each one sets. */
const SIDES: Record<string, string[]> = {
  left: ['left'],
  right: ['right'],
  top: ['top'],
  bottom: ['bottom'],
  x: ['left', 'right'],
  y: ['top', 'bottom'],
  rest: ['left', 'right', 'top', 'bottom'],
};

/** The right margin for notes, wider than `uniform` (which is what the other sides keep). */
function rightMargin(text: string, uniform: SyntaxNode): string {
  const match = /^(\d+(?:\.\d+)?|\.\d+)(cm|mm|in|pt)$/.exec(slice(text, uniform));
  const cm = match ? Number(match[1]) * CM[match[2]] : 0;
  return cm < NOTE_MARGIN_CM ? `${NOTE_MARGIN_CM}cm` : `${Math.ceil(cm - 1e-9) + 1}cm`;
}

/** Centimetres per absolute unit. */
const CM: Record<string, number> = { cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72 };

/** Notes need about this much room (drafting's default note width fits). */
const NOTE_MARGIN_CM = 4;
