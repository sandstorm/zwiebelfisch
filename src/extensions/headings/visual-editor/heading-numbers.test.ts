// @vitest-environment jsdom
// Tests for heading-numbers.ts: the numbers the Visual editor shows in front of headings, as the engine tells them.
import { readFileSync } from 'node:fs';
import type { Editor } from '@tiptap/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { EventEmitter } from '../../../core/event-emitter/event-emitter';
import { TypstDocument } from '../../../core/typst-document/typst-document';
import { createEngine, type TypstEngine } from '../../../core/typst-engine/typst-engine';
import { createVisualEditor } from '../../../testing/testing';

// jsdom lacks layout; ProseMirror only needs these to exist.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let engine: TypstEngine;
beforeAll(async () => {
  engine = await createEngine(new Uint8Array(readFileSync('src/core/typst-engine/wasm.gen/typst_engine_bg.wasm')));
});

/** A Visual editor over `source`, compiled when `compile` is called; `files` are the project's others. */
function setup(source: string, files: Record<string, string> = {}) {
  const parent = document.body.appendChild(document.createElement('div'));
  const doc = new TypstDocument(source);
  const rendered = new EventEmitter<void>();
  let compiled = '';
  const headingNumbers = async (path: string, text: string) => (text === compiled ? engine.headingNumbers(path) : null);
  createVisualEditor(parent, doc, { preview: { headingNumbers, onDidRender: rendered.event } });
  const compile = async (main = '/main.typ') => {
    for (const [path, text] of Object.entries({ ...files, '/main.typ': doc.text })) engine.setSource(path, text);
    // with errors, the pages before stay
    if (engine.compile(main).diagnostics.every(({ severity }) => severity !== 'error')) compiled = doc.text;
    rendered.fire();
    await new Promise((resolve) => setTimeout(resolve));
  };
  /** The headings as they read, those with a number after it. */
  const shown = () => [...parent.querySelectorAll<HTMLElement>('h1, h2, h3')].map((h) => [h.dataset.headingNumber, h.textContent].filter(Boolean).join(' '));
  const { editor } = parent.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  return { doc, compile, shown, editor };
}

/** The numbers and texts of the headings of `source`, compiled. */
async function numbered(source: string, files?: Record<string, string>): Promise<string[]> {
  const { compile, shown } = setup(source, files);
  await compile();
  return shown();
}

describe('heading numbers', () => {
  it('are those Typst gives the headings, whatever the numbering', async () => {
    expect(await numbered('= Intro\n\n#set heading(numbering: "1.1")\n\n= A\n\n== A1\n\n= B\n\n=== B0\n')).toEqual(['Intro', '1 A', '1.1 A1', '2 B', '2.0.1 B0']);
    expect(await numbered('#set heading(numbering: (..n) => "§" + str(n.pos().last()))\n\n= A\n\n= B\n')).toEqual(['§1 A', '§2 B']);
    expect(await numbered('= A\n\n== B\n')).toEqual(['A', 'B']);
  });

  it('come from a template, too, and count headings nested in blocks', async () => {
    const files = { '/template.typ': '#let template(body) = { set heading(numbering: "I.a"); body }\n' };
    expect(await numbered('#import "template.typ": template\n#show: template\n\n= Ä 😀\n\n#block[\n  == Nested\n]\n\n== B\n', files)).toEqual(expect.arrayContaining(['I Ä 😀', 'I.b B']));
  });

  it('go on from the files before, in the document that includes this one', async () => {
    const { compile, shown } = setup('= Second\n', { '/book.typ': '#set heading(numbering: "1.")\n= First\n#include "main.typ"\n' });
    await compile('/book.typ');
    expect(shown()).toEqual(['2. Second']);
  });

  it('stay with their headings while typing, and are asked for again with the next compile', async () => {
    const { compile, shown, editor, doc } = setup('#set heading(numbering: "1.")\n\nText\n\n= A\n\n= B\n');
    await compile();
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && node.textContent === 'A') end = pos + node.nodeSize - 1;
    });
    editor.chain().setTextSelection(end).insertContent('!').splitBlock().setNode('heading', { level: 1 }).insertContent('New').run();
    expect(shown()).toEqual(['1. A!', 'New', '2. B']);
    await compile();
    expect(shown()).toEqual(['1. A!', '2. New', '3. B']);
    expect(doc.text).toBe('#set heading(numbering: "1.")\n\nText\n\n= A!\n\n= New\n\n= B\n');
  });

  it('go with a deleted heading, and leave one turned into a paragraph', async () => {
    const { compile, shown, editor } = setup('#set heading(numbering: "1.")\n\n= A\n\n= B\n\n= C\n');
    await compile();
    const headings: { from: number; to: number }[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') headings.push({ from: pos, to: pos + node.nodeSize });
    });
    editor.view.dispatch(editor.state.tr.delete(headings[0].from, headings[0].to));
    expect(shown()).toEqual(['2. B', '3. C']);
    editor.chain().setTextSelection(headings[0].from + 1).setNode('paragraph').run();
    expect(shown()).toEqual(['3. C']);
    expect(editor.view.dom.querySelectorAll('[data-heading-number]')).toHaveLength(1);
  });

  it('stay as they are while the document has errors', async () => {
    const { compile, shown, doc } = setup('#set heading(numbering: "1.")\n\n= A\n');
    await compile();
    doc.setText('#set heading(numbering: "1.")\n\n= A\n\n#unknown\n', 'source');
    await compile();
    expect(shown()).toEqual(['1. A']);
  });
});
