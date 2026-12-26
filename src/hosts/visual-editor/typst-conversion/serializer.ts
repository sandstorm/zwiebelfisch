// Serializing the Visual editor's document back to Typst (ProseMirrorToTypstSerializer). See typst-conversion.ts.
import type { Mark, Node } from '@tiptap/pm/model';
import { TypstConversions } from './typst-conversions';
import type { Around, TypstSerializeState } from './typst-conversion';
import { labelSyntax } from './labels';
import { separator } from './separators';
import type { InlineLayout } from './unchanged-nodes';
import { escapeAfterSyntax, markupSource } from '../../../core/typst-syntax/typst-syntax';

/**
 * `doc` printed, with its position map (cached in its schema's `TypstConversions.printed`).
 *
 * Untouched nodes print their source, edited ones through their specs' toTypst; every stretch of output remembers the
 * document range showing it (the position map).
 */
export function printed(doc: Node): Printed {
  const grammar = TypstConversions.of(doc.type.schema);
  let result = grammar.printed.get(doc);
  if (!result) {
    const serializer = new ProseMirrorToTypstSerializer(grammar);
    serializer.hidden(doc.attrs.lead);
    serializer.blocks(doc, 0, '\n\n');
    serializer.hidden(doc.attrs.trail);
    result = serializer.finish();
    grammar.printed.set(doc, result);
  }
  return result;
}

/** A stretch of printed source and the document range showing it (empty for hidden syntax). */
export interface Span {
  from: number;
  to: number;
  pmFrom: number;
  pmTo: number;
  /** text: one character per position; atom: shown as a whole; syntax: hidden. */
  kind: 'text' | 'atom' | 'syntax';
}

/** A document's source and its position map. */
export interface Printed {
  text: string;
  /** Tile the text in order; their document ranges are in order, too. */
  spans: Span[];
  /** The last visible position, where source after it maps. */
  end: number;
}

/**
 * Serializes a document: the `TypstSerializeState` the specs' toTypst functions write edited blocks through (its
 * members are documented there); accumulates source text with the positions showing it.
 */
class ProseMirrorToTypstSerializer implements TypstSerializeState {
  private text = '';
  private readonly spans: Span[] = [];
  /** Hidden syntax waiting for the next visible position. */
  private pending: Span[] = [];
  private end = 0;
  private indent = '';
  /** The text so far ends a line: the next one gets `indent` (unless it is empty). */
  private lineStart = false;
  /** What must follow the atom printed last if no whitespace does (see `terminator`). */
  private terminator = '';

  constructor(private readonly grammar: TypstConversions) {}

  hidden(src: string): void {
    const written = this.spans.length;
    this.write(src, 'syntax', 0, 0);
    this.pending.push(...this.spans.slice(written)); // syntax spans are never merged: all are new
  }

  shown(src: string, kind: 'text' | 'atom', pmFrom: number, pmTo: number): void {
    this.settle(pmFrom);
    this.write(src, kind, pmFrom, pmTo);
    this.end = pmTo;
  }

  endBlock(pos: number, empty: boolean): void {
    this.settle(pos);
    this.end = pos;
    if (empty) this.spans.push({ from: this.text.length, to: this.text.length, pmFrom: pos, pmTo: pos, kind: 'text' });
  }

  closing(src: string): void {
    this.write(src, 'syntax', this.end, this.end);
  }

  after(src: string): void {
    if (this.pending.length > 0) this.hidden(src);
    else this.closing(src);
  }

  indented(print: () => void, by = '  '): void {
    const outer = this.indent;
    this.indent += by;
    print();
    this.indent = outer;
  }

  blocks(container: Node, start: number, defaultSep: string): void {
    container.forEach((child, offset, index) => {
      this.block(child, container, start + offset);
      const next = container.maybeChild(index + 1);
      if (next) this.hidden(separator(this.grammar, child, next, defaultSep));
    });
  }

  block(node: Node, parent: Node, pos: number): void {
    this.unlabelled(node, parent, pos);
    if (node.attrs.label) this.after(labelSyntax(node.attrs.label));
  }

  textblock(block: Node, pos: number): void {
    this.inline(block, pos + 1);
    this.endBlock(pos + block.nodeSize - 1, block.content.size === 0);
  }

  inline(block: Node, start: number): void {
    printInline(this, this.grammar, block, start);
  }

  item(item: Node, pos: number, prefix: string, indent = `${this.lineIndent()}  `): void {
    this.hidden(prefix);
    this.indented(() => this.blocks(item, pos + 1, '\n'), indent);
  }

  /** The whitespace starting the present line, besides `indent` (a list inside a table cell's indented lines). */
  private lineIndent(): string {
    return /^[ \t]*/.exec(this.text.slice(this.text.lastIndexOf('\n') + 1))![0].slice(this.indent.length);
  }

  finish(): Printed {
    this.settle(this.end);
    return { text: this.text, spans: this.spans, end: this.end };
  }

  private unlabelled(node: Node, parent: Node, pos: number): void {
    const unchangedLayout = this.grammar.unchanged.get(node);
    if (unchangedLayout) return this.layout(node, unchangedLayout, pos + 1);
    if (this.grammar.unchanged.has(node)) return this.unchangedItem(node, pos);
    if (isSourceAtom(node)) return this.shown(node.attrs.src, 'atom', pos, pos + 1);
    const toTypst = this.grammar.node(node.type)?.typst?.toTypst;
    if (toTypst) toTypst(this, node, pos, parent);
    else this.textblock(node, pos);
  }

  /** A textblock unchanged since parsed: its `src`, with the content positions its layout assigns. */
  private layout(block: Node, { runs, tail, closing }: InlineLayout, start: number): void {
    const src: string = block.attrs.src;
    let from = 0;
    let pos = start;
    for (const run of runs) {
      this.hidden(src.slice(from, from + run.hidden));
      from += run.hidden;
      this.shown(src.slice(from, from + run.length), run.kind, pos, pos + run.size);
      from += run.length;
      pos += run.size;
    }
    this.hidden(src.slice(from, from + tail));
    this.endBlock(pos, pos === start);
    this.closing(src.slice(from + tail, from + tail + closing));
  }

  /** An item unchanged since parsed (a task item): its marker, then its only child, which is unchanged, too. */
  private unchangedItem(item: Node, pos: number): void {
    const src: string = item.attrs.src;
    const body: string = item.firstChild?.attrs.src ?? '';
    if (item.childCount !== 1 || !src.endsWith(body)) return this.shown(src, 'atom', pos, pos + item.nodeSize);
    this.hidden(src.slice(0, src.length - body.length));
    this.block(item.firstChild!, item, pos + 1);
  }

  private settle(pos: number): void {
    for (const span of this.pending) span.pmFrom = span.pmTo = pos;
    this.pending = [];
  }

  /** Writes `src` with its lines but empty ones indented by `indent`; the indentation of a line `src` starts is syntax of its own. */
  private write(src: string, kind: Span['kind'], pmFrom: number, pmTo: number): void {
    if (!src) return;
    const missing = (this.terminator === '\n' ? /^\s*\n/ : /^\s/).test(src) ? '' : this.terminator;
    this.terminator = kind === 'atom' ? terminator(src) : '';
    if (missing) this.write(missing, 'syntax', pmFrom, pmFrom);
    if (this.indent && this.lineStart && src[0] !== '\n') this.append(this.indent, 'syntax', pmFrom, pmFrom);
    this.lineStart = src.endsWith('\n');
    this.append(this.indent ? src.replace(/\n(?=[^\n])/g, `\n${this.indent}`) : src, kind, pmFrom, pmTo);
  }

  private append(text: string, kind: Span['kind'], pmFrom: number, pmTo: number): void {
    const from = this.text.length;
    this.text += text;
    const last = this.spans.at(-1);
    if (kind === 'text' && text.length === pmTo - pmFrom) {
      if (last?.kind === 'text' && last.pmTo === pmFrom) {
        last.to = this.text.length;
        last.pmTo = pmTo;
        return;
      }
    } else if (kind === 'text') {
      kind = 'atom';
    }
    this.spans.push({ from, to: this.text.length, pmFrom, pmTo, kind });
  }
}

/** The whitespace an atom's source needs after it to end: a line break's `\\` (else an escape), a line comment. */
function terminator(src: string): string {
  if (src === '\\') return ' ';
  return /^\/\/[^\n]*$/.test(src) ? '\n' : '';
}

/** A block shown as a whole and printed as its `src`: raw blocks, images, page breaks, rules. */
function isSourceAtom(node: Node): boolean {
  return node.isBlock && node.isAtom && typeof node.attrs.src === 'string';
}

// ------------------------------------------------------------ inline content

/**
 * Prints inline content: each formatted span opens with its syntax (longer
 * spans outside), as its mark's spec prints it (`*x*` or `#strong[x]`, so the
 * result parses back the same; a link showing its own URL bare). Raw text
 * (inline code) holds no markup: it is always innermost, closed and reopened
 * around any other formatting change.
 */
function printInline(out: TypstSerializeState, grammar: TypstConversions, block: Node, start: number): void {
  const pieces = inlinePieces(grammar, block, start);
  const isRaw = (mark: Mark) => grammar.mark(mark.type.name)?.typst.raw === true;
  const open: { mark: Mark; close: string }[] = [];
  let printedSoFar = '';
  const hidden = (syntax: string) => {
    printedSoFar += syntax;
    out.hidden(syntax);
  };
  const closeFrom = (index: number) => {
    while (index >= 0 && open.length > index) hidden(open.pop()!.close);
  };
  pieces.forEach((piece, i) => {
    closeFrom(open.findIndex((o) => !o.mark.isInSet(piece.marks)));
    let text = piece.text;
    let opening = marksToOpen(pieces, i, open, isRaw);
    if (opening.length > 0 && open.length > 0 && isRaw(open.at(-1)!.mark)) {
      closeFrom(open.length - 1);
      opening = marksToOpen(pieces, i, open, isRaw);
    }
    opening.forEach(({ mark, end }, n) => {
      const { typst } = grammar.mark(mark.type.name)!;
      const spanText = pieces.slice(i, end + 1).map((p) => p.text).join('');
      const next = pieces[end + 1];
      const around: Around = { before: printedSoFar.at(-1), after: next?.code ? '`' : next?.text[0], first: piece.text, last: pieces[end].text, text: spanText };
      if (n === opening.length - 1 && end === i && piece.escaped && typst.isBare?.(mark, piece.node.text!, around)) {
        open.push({ mark, close: '' });
        text = piece.node.text!;
        return;
      }
      const syntax = typst.toTypst(mark, around);
      hidden(syntax.open);
      open.push({ mark, close: syntax.close });
    });
    if (piece.escaped) text = guarded(grammar, printedSoFar, pieces[i - 1]?.node, text);
    printedSoFar += text;
    printPiece(out, piece, text);
  });
  while (open.length > 0) hidden(open.pop()!.close);
}

function inlinePieces(grammar: TypstConversions, block: Node, start: number): Piece[] {
  const pieces: Piece[] = [];
  let lineStart = true;
  block.forEach((child, offset) => {
    const marks = formatting(grammar, child);
    const code = marks.some((m) => grammar.mark(m.type.name)!.typst.raw);
    const original = code ? null : child.isText ? originalSource(child) : atomSource(grammar, child, block);
    const plain = child.text?.replace(/\n/g, ' ') ?? '';
    const text = original ?? (code ? plain : escapeMarkup(plain, lineStart));
    pieces.push({ marks, text, escaped: original === null && !code, code, node: child, pos: start + offset });
    lineStart = /\n\s*$|^\/\//.test(text) || (lineStart && !text.trim());
  });
  return pieces.map((piece, i) => (piece.escaped ? { ...piece, text: escapeEnds(piece.text, pieces[i - 1]?.text, pieces[i + 1]?.text) } : piece));
}

/** The marks `node` is printed with: only text can be raw text, atoms keep their own source. */
function formatting(grammar: TypstConversions, node: Node): Mark[] {
  if (endsCode(node)) return [];
  return node.marks.filter((mark) => {
    const spec = grammar.mark(mark.type.name);
    return spec !== undefined && (node.isText || !spec.typst.raw);
  });
}

/** Escaped `text` with its first or last character escaped where it would start other syntax with its neighbour: `/` before a comment, `-` beside a dash. */
function escapeEnds(text: string, before = '', after = ''): string {
  const start = text.startsWith('-') && before.endsWith('-') ? `\\${text}` : text;
  const isJoined = /[-./]$/.test(start) && after.startsWith(start.at(-1)!) && start.at(-2) !== '\\';
  return isJoined ? `${start.slice(0, -1)}\\${start.at(-1)}` : start;
}

/** The `;` ending the code before it (`#f(x); text`): it must stay right after it, whatever formatting starts there. */
function endsCode(node: Node): boolean {
  return node.type.name === 'rawInline' && node.attrs.src === ';';
}

interface Piece {
  /** Formatting marks, in schema order. */
  marks: readonly Mark[];
  text: string;
  /** The printed text is `node`'s text, escaped. */
  escaped: boolean;
  /** The printed text is `node`'s text as is, inside raw text (inline code). */
  code: boolean;
  node: Node;
  pos: number;
}

/** How a decoded escape or shorthand was written, if its text is unchanged. */
function originalSource(node: Node): string | null {
  const original = node.marks.find((m) => m.type.name === 'typstSource');
  return original && original.attrs.text === node.text ? original.attrs.src : null;
}

/** The source an inline atom of `block` prints: its spec's, else its `src` (code without `#` in markup form). */
function atomSource(grammar: TypstConversions, atom: Node, block: Node): string {
  const own = grammar.node(atom.type)?.typst?.atomToTypst;
  if (own) return own(atom);
  if (atom.attrs.code) return markupSource(atom.attrs.src);
  const oneLine = atom.type.name !== 'rawInline' && grammar.node(block.type)?.typst?.oneLine;
  return oneLine ? atom.attrs.src.replace(/\s*\n\s*/g, ' ') : atom.attrs.src;
}

/** Escapes text so Typst reads it back as exactly this text. */
export function escapeMarkup(text: string, lineStart: boolean): string {
  const escaped = text.replace(INLINE_HAZARD, (c) => `\\${c}`);
  return lineStart ? escapeLineStart(escaped) : escaped;
}

/** Escapes what only counts as markup at the start of a line. */
function escapeLineStart(text: string): string {
  return text.replace(LINE_START_MARKER, '$1\\$2').replace(ENUM_NUMBER, '$1\\.');
}

/** Characters that would start markup anywhere: `*`, `#`, shorthands (`--`, `...`), comments (`//`), … */
const INLINE_HAZARD = /[\\*_#$@<[\]`~]|-(?=[-?\d])|\.(?=\.\.)|\/(?=[/*])/g;
/** Heading, list, enum and term markers, which only count at the start of a line. */
const LINE_START_MARKER = /^(\s*)(=+|[-+/])(?=\s|$)/;
const ENUM_NUMBER = /^(\s*\d+)\.(?=\s|$)/;

/**
 * The marks of `pieces[index]` not open yet, with the last piece they span;
 * longer spans first, raw text last (it spans only pieces formatted alike).
 */
function marksToOpen(pieces: Piece[], index: number, open: { mark: Mark }[], isRaw: (mark: Mark) => boolean): { mark: Mark; end: number }[] {
  const rawFirst = (mark: Mark) => Number(isRaw(mark));
  return pieces[index].marks
    .filter((mark) => !open.some((o) => o.mark.eq(mark)))
    .map((mark) => ({ mark, end: isRaw(mark) ? alikeEnd(pieces, index) : spanEnd(pieces, index, mark) }))
    .sort((a, b) => rawFirst(a.mark) - rawFirst(b.mark) || b.end - a.end);
}

/** The last piece of the run from `start` with the same formatting. */
function alikeEnd(pieces: Piece[], start: number): number {
  let end = start;
  while (end + 1 < pieces.length && sameMarks(pieces[end + 1].marks, pieces[start].marks)) end++;
  return end;
}

function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark, i) => mark.eq(b[i]));
}

function spanEnd(pieces: Piece[], start: number, mark: Mark): number {
  let end = start;
  while (end + 1 < pieces.length && mark.isInSet(pieces[end + 1].marks)) end++;
  return end;
}

/**
 * Escaped `text` with more escapes where what is printed before it (`before`, of the node `previous`) would take it in: a
 * content block's `[` (its start is a line's start), a call's `]`, or the node, as its spec's `escapeAfter` says.
 */
function guarded(grammar: TypstConversions, before: string, previous: Node | undefined, text: string): string {
  if (before.endsWith('[')) return escapeLineStart(text);
  const guardedText = before.endsWith(']') ? escapeAfterSyntax('#[]', text) : text;
  return (previous && grammar.node(previous.type)?.typst?.escapeAfter?.(previous, guardedText)) ?? guardedText;
}

/**
 * Prints `text`, which shows `node`: escaped text one character per position,
 * its escaping backslashes hidden; code likewise, with no escapes.
 */
function printPiece(out: TypstSerializeState, { escaped, code, node, pos }: Piece, text: string): void {
  if (code) return out.shown(text, 'text', pos, pos + node.nodeSize);
  if (!escaped) return out.shown(text, 'atom', pos, pos + node.nodeSize);
  let at = pos;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) out.hidden(text[i++]);
    out.shown(text[i], 'text', at, ++at);
  }
}
