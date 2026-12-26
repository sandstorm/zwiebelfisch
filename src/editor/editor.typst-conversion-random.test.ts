// Tests for the promises of the Typst ↔ ProseMirror conversion (hosts/visual-editor/typst-conversion) with the built-in
// extensions, over the project's own .typ files and random edits:
// 1. any text, broken Typst included, prints back byte for byte
// 2. what an edited document prints reads back as the same document
// 3. an edit changes only the source of the block it was made in
// The random choices depend on the text alone, so a failure comes back on every run. Make each one a named case in
// editor.typst-conversion.test.ts, then fix it: the spec's `toTypst`, or its parse rule returns null.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Node } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import type { TextChange } from '../core/typst-document/typst-document';
import { serializeToTypst, typstChanges } from '../hosts/visual-editor/typst-conversion/typst-conversion';
import { FIXTURES, parseTypst, schema } from '../testing/testing';

type Random = () => number;
interface Block {
  node: Node;
  from: number;
  to: number;
}

const FILES = ['docs', 'demo/examples'].flatMap((folder) =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.typ')).map((path) => join(folder, path)));
/** How often each kind of edit is tried per text; raise it to search for new failures (`CONVERSION_RUNS=50`). */
const RUNS = Number(process.env.CONVERSION_RUNS ?? 4);
/** The longest text edited: a failure should be small enough to read. */
const MAX_LENGTH = 1500;
/** What is typed, and put into a text to break it: markup of every kind, and what is none. */
const TYPED = ['a', 'word', ' ', ' x', '*', '_', '#', '#x', '$', '`', '-', '--', '...', '= ', '- ', '+ ', '1. ', '/ ', '/', '[', ']', '(', ')', ';', '.b', '@a', '<b>', '\\', '//', '/*', '*/', '"', '~', 'https://a.b', '😀'];

/** The texts to edit: the fixtures, and every three blocks that follow each other in the project's files. */
const TEXTS = [...new Set([...Object.values(FIXTURES), ...FILES.flatMap((path) => excerpts(parseTypst(readFileSync(path, 'utf8'))))])];

const EDITS: Record<string, (tr: Transaction, random: Random) => Transaction | null> = {
  type: (tr, random) => insertAt(tr, random, pick(TYPED, random)),
  delete: (tr, random) => inBlock(tr, random, (_, from, to) => tr.delete(from, to)),
  mark: (tr, random) =>
    inBlock(tr, random, ({ node }, from, to) => {
      const mark = schema.marks[pick(['bold', 'italic', 'underline', 'strike', 'highlight', 'code'], random)];
      if (!node.type.allowsMarkType(mark)) return null;
      return tr.doc.rangeHasMark(from, to, mark) ? tr.removeMark(from, to, mark) : tr.addMark(from, to, mark.create());
    }),
  split: (tr, random) => {
    const block = pick(textblocks(tr.doc), random);
    // the editor's keys never split a table's caption or header, whose node allows one block
    return block && canSplit(tr.doc, block) ? tr.split(between(block.from, block.to, random)) : null;
  },
  join: (tr, random) => {
    const blocks = textblocks(tr.doc).filter((block) => canSplit(tr.doc, block) && !isInTable(tr.doc, block));
    const index = Math.floor(random() * (blocks.length - 1));
    if (blocks.length < 2) return null;
    return tr.deleteRange(between(blocks[index].from, blocks[index].to, random), between(blocks[index + 1].from, blocks[index + 1].to, random));
  },
};

describe('Typst ↔ ProseMirror conversion, on the project’s own files', () => {
  it('prints every file back byte for byte', () => {
    expect(FILES.length).toBeGreaterThan(30);
    for (const path of FILES) {
      const text = readFileSync(path, 'utf8');
      expect(serializeToTypst(parseTypst(text)), path).toBe(text);
    }
  });

  it('prints any text back byte for byte, broken Typst included', () => {
    for (const text of TEXTS) {
      const random = seeded(text);
      for (let run = 0; run < 2 * RUNS; run++) {
        const broken = brokenBy(text, random);
        expect(serializeToTypst(parseTypst(broken))).toBe(broken);
      }
    }
  });

  for (const [name, edit] of Object.entries(EDITS)) {
    it(`reads back what a random edit prints: ${name}`, () => {
      const failures = forEachEdit(edit, ({ text, tr }) => {
        if (isKnownLimit(tr.doc)) return null;
        const printed = serializeToTypst(tr.doc);
        const [want, got] = [shape(tr.doc), shape(parseTypst(printed))].map((doc) => JSON.stringify(doc));
        return want === got ? null : { text, printed, want, got };
      });
      expect(failures[0]).toBeUndefined();
    });
  }

  it('changes only the source of the edited block', () => {
    for (const name of ['type', 'delete', 'mark', 'split']) {
      const failures = forEachEdit(EDITS[name], ({ text, tr }) => {
        const changes = typstChanges(tr, text);
        const { from, to } = editedSource(tr);
        const isInside = changes.every((change) => change.from >= from && change.to <= to);
        return isInside && applied(text, changes) === serializeToTypst(tr.doc) ? null : { text, changes, from, to };
      });
      expect(failures[0], name).toBeUndefined();
    }
  });
});

/** Tries `edit` on every text; what `check` returned for those it did not like, the shortest text first. */
function forEachEdit<T extends { text: string }>(edit: (tr: Transaction, random: Random) => Transaction | null, check: (edited: { text: string; tr: Transaction }) => T | null): T[] {
  const failures: T[] = [];
  let edits = 0;
  for (const text of TEXTS) {
    const random = seeded(text);
    const doc = parseTypst(text);
    for (let run = 0; run < RUNS; run++) {
      const tr = edit(EditorState.create({ doc }).tr, random);
      if (!tr?.docChanged) continue;
      edits++;
      const failure = check({ text, tr });
      if (failure) failures.push(failure);
    }
  }
  expect(edits).toBeGreaterThan(TEXTS.length); // the edits are possible at all
  return failures.sort((a, b) => a.text.length - b.text.length);
}

// ------------------------------------------------------------ random edits

/** Random numbers that depend on `text` only (mulberry32). */
function seeded(text: string): Random {
  let seed = [...text].reduce((hash, char) => Math.imul(hash ^ char.codePointAt(0)!, 0x01000193), 0x811c9dc5);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function pick<T>(list: readonly T[], random: Random): T {
  return list[Math.floor(random() * list.length)];
}

function between(from: number, to: number, random: Random): number {
  return from + Math.floor(random() * (to - from + 1));
}

function excerpts(doc: Node): string[] {
  const texts: string[] = [];
  for (let i = 0; i < doc.childCount; i += 2) {
    const blocks = doc.children.slice(i, i + 3);
    texts.push(serializeToTypst(schema.topNodeType.create({ lead: '', trail: '\n' }, blocks)));
  }
  return texts.filter((text) => text.length <= MAX_LENGTH);
}

/** `text` with up to three characters replaced by markup, in three places. */
function brokenBy(text: string, random: Random): string {
  let broken = text;
  for (let i = 0; i < 3; i++) {
    const at = between(0, broken.length, random);
    broken = broken.slice(0, at) + pick([...TYPED, '\n', '\n\n'], random) + broken.slice(at + between(0, 3, random));
  }
  return broken;
}

function insertAt(tr: Transaction, random: Random, text: string): Transaction | null {
  const block = pick(textblocks(tr.doc), random);
  return block ? tr.insertText(text, between(block.from, block.to, random)) : null;
}

/** `change` for a random range inside a random textblock. */
function inBlock(tr: Transaction, random: Random, change: (block: Block, from: number, to: number) => Transaction | null): Transaction | null {
  const block = pick(textblocks(tr.doc), random);
  if (!block) return null;
  const [from, to] = [between(block.from, block.to, random), between(block.from, block.to, random)].sort((a, b) => a - b);
  return from === to ? null : change(block, from, to);
}

function textblocks(doc: Node): Block[] {
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) blocks.push({ node, from: pos + 1, to: pos + 1 + node.content.size });
  });
  return blocks;
}

function canSplit(doc: Node, { node, from }: Block): boolean {
  const $pos = doc.resolve(from);
  const index = $pos.index(-1);
  return $pos.node(-1).canReplaceWith(index, index, node.type);
}

function isInTable(doc: Node, { from }: Block): boolean {
  const $pos = doc.resolve(from);
  return Array.from({ length: $pos.depth }, (_, depth) => $pos.node(depth)).some((node) => node.type.name === 'table');
}

// ----------------------------------------------------- the edited source

/** The source of the top-level block `tr` changed, with the separator after it. */
function editedSource(tr: Transaction): { from: number; to: number } {
  const { from } = tr.steps[0] as unknown as { from: number };
  const edited = tr.before.resolve(from).index(0);
  const length = (count: number) => (count === 0 ? 0 : serializeToTypst(tr.before.type.create({ ...tr.before.attrs, trail: '' }, tr.before.children.slice(0, count))).length);
  const end = edited + 1 < tr.before.childCount ? length(edited + 1) + (tr.before.child(edited).attrs.sep ?? '').length : Infinity;
  return { from: length(edited), to: end };
}

function applied(text: string, changes: readonly TextChange[]): string {
  return [...changes].reverse().reduce((result, { from, to, insert }) => result.slice(0, from) + insert + result.slice(to), text);
}

// --------------------------------------------------- comparing documents

/**
 * Documents Typst (or the Visual editor's reading of it) cannot tell from another: they do not read back the same. The
 * list may only get shorter.
 * - an item with no text before its nested list, a task of two paragraphs: read as raw Typst
 * - a paragraph starting with a space after a list: Typst reads the indented line as part of the last item
 */
function isKnownLimit(doc: Node): boolean {
  let isLimit = false;
  doc.descendants((node, _pos, parent, index) => {
    isLimit ||= isUnreadItem(node) || (/^\s/.test(node.textContent) && isAfterList(parent!, index));
  });
  return isLimit;
}

function isUnreadItem(node: Node): boolean {
  if (node.childCount < 2) return false;
  return node.type.name === 'taskItem' || (node.type.name === 'listItem' && node.firstChild!.content.size === 0);
}

function isAfterList(parent: Node, index: number): boolean {
  return parent.child(index).type.name === 'paragraph' && index > 0 && parent.child(index - 1).type.name.endsWith('List');
}

interface Shape {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: string;
  content: Shape[];
}

/** Attributes that keep how the source was written, not what it says. */
const NOTATION = ['src', 'sep', 'lead', 'trail', 'layout', 'marker', 'indent', 'fence'];

/** What `node` says in Typst: without its notation, and without what means nothing there (see `addChild`, `trimmed`). */
function shape(node: Node): Shape {
  const attrs = Object.fromEntries(Object.entries(node.attrs).filter(([name]) => !NOTATION.includes(name)));
  if (attrs.label) attrs.label = attrs.label.name;
  if (node.type.name.startsWith('raw')) return { type: 'raw', attrs: { label: attrs.label ?? null, src: (node.attrs.code ? '#' : '') + node.attrs.src }, content: [] };
  const content: Shape[] = [];
  node.forEach((child) => addChild(content, child, node));
  if (node.isTextblock && !node.type.spec.code) trimmed(content);
  // raw Typst alone in a paragraph is a raw block
  if (node.type.name === 'paragraph' && content.length === 1 && content[0].type === 'raw') return { ...content[0], attrs: { ...content[0].attrs, label: attrs.label } };
  return { type: node.type.name, attrs, content };
}

/** Adds the shape of `child`: text joined, a line break in it a space, empty paragraphs dropped, neighbouring lists of a kind one list. */
function addChild(content: Shape[], child: Node, parent: Node): void {
  if (child.isText || child.type.name === 'softBreak') return addText(content, child, parent.type.spec.code === true);
  const added = shape(child);
  const last = content.at(-1);
  if (added.type.endsWith('List') && last?.type === added.type) last.content.push(...added.content);
  else if (added.type !== 'paragraph' || added.content.length > 0) content.push(added);
  if (child.isInline && String(child.attrs.src).startsWith('//')) content.push({ type: 'text', text: ' ', marks: '', content: [] }); // the line's end
}

function addText(content: Shape[], child: Node, isCodeBlock: boolean): void {
  const names = child.marks.filter((mark) => mark.type.name !== 'typstSource').map((mark) => mark.type.name + (mark.attrs.href ?? ''));
  if (isCodeBlock || (child.isText && names.includes('code'))) return append(content, isCodeBlock ? child.text! : child.text!.replace(/\n/g, ' '), names.join(' '));
  for (const part of (child.text ?? ' ').split(/(\s+)/).filter(Boolean)) {
    if (part.trim()) append(content, part, names.join(' '));
    else if (!endsInSpace(content.at(-1))) append(content, ' ', ''); // a formatted space looks like any other
  }
}

function endsInSpace(last: Shape | undefined): boolean {
  return last?.type === 'hardBreak' || (last?.marks === '' && last.text!.endsWith(' '));
}

function append(content: Shape[], text: string, marks: string): void {
  const last = content.at(-1);
  if (last?.type === 'text' && last.marks === marks) last.text += text;
  else content.push({ type: 'text', text, marks, content: [] });
}

/** Removes the spaces at the ends of a textblock's `content`. */
function trimmed(content: Shape[]): void {
  const first = content[0];
  if (first?.marks === '') first.text = first.text!.trimStart();
  if (first?.text === '') content.shift();
  const last = content.at(-1);
  if (last?.marks === '') last.text = last.text!.trimEnd();
  if (last?.text === '') content.pop();
}
