// @vitest-environment jsdom
// Tests for editor.ts: the document's text styles (the built-in `documentStyles`) and the zoom (`visualZoom`) in the
// composed widget's Visual editor, measured by the engine; preview mocked: no worker in jsdom.
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { SourceRange } from '../core/typst-document/typst-document';
import { createEngine, type TypstEngine } from '../core/typst-engine/typst-engine';
import { createEditor } from './editor';

const preview = vi.hoisted(() => ({
  rendered: new Set<() => void>(),
  textStyles: async (_path: string, _ranges: SourceRange[], _text: string): Promise<unknown> => null,
}));

vi.mock('../hosts/preview/preview', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Preview: class {
    onDidLoad = () => ({ dispose() {} });
    onDidCrash = () => ({ dispose() {} });
    isEmpty = true;
    registerPaneOverlay = () => ({ dispose() {} });
    update() {}
    reveal() {}
    snippet = async () => null;
    onDidRender = (listener: () => void) => (preview.rendered.add(listener), { dispose: () => preview.rendered.delete(listener) });
    onDidClickPage = () => ({ dispose() {} });
    createPageOverlay = () => ({ set() {}, dispose() {} });
    boxesFor = async () => [];
    // as the engine sets the text last compiled
    textStyles = async (path: string, ranges: SourceRange[], text: string) => preview.textStyles(path, ranges, text);
    headingNumbers = async () => null;
    onDidChangeDiagnostics = () => ({ dispose() {} });
    zoom = 'fit';
    setZoom() {}
    scale = 1;
    visiblePage = { index: 0, count: 0 };
    onDidChangeView = () => ({ dispose() {} });
    registerViewOption = () => ({ dispose() {} });
    viewOptions = () => [];
    onDidChangeViewOptions = () => ({ dispose() {} });
    engineMemory = 0;
    onDidChangeEngineMemory = () => ({ dispose() {} });
    setViewOptionValues() {}
    registerRenderer = () => ({ dispose() {} });
    renderers = () => [{ id: 'pages', label: 'Pages' }];
    activeRenderer = 'pages';
    setActiveRenderer() {}
    onDidChangeRenderers = () => ({ dispose() {} });
    dispose() {}
  },
}));

// jsdom lacks layout; ProseMirror only needs these to exist.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const MAIN = `#set text(size: 10pt)
#show heading: set text(size: 25pt, fill: rgb("#cc0000"))

= Title

First paragraph.

Second paragraph.
`;

const GROUNDS = `/// @style block Note
#let note(it) = block(fill: rgb("#eeeeff"), inset: 10pt, it)

#note[
  One.

  Two.
]

#table(columns: 2, fill: (_, y) => if y == 0 { navy }, [*Head*], [*B*], [Cell], [D])
`;

let engine: TypstEngine;
beforeAll(async () => {
  const file = (path: string) => new Uint8Array(readFileSync(`src/core/typst-engine/${path}`));
  engine = await createEngine(file('wasm.gen/typst_engine_bg.wasm'));
  for (const face of ['Regular', 'Bold']) engine.addFont(file(`fonts.gen/LibertinusSerif-${face}.otf`));
});

function setup(settings: Record<string, unknown> = {}, main = MAIN) {
  const host = document.body.appendChild(document.createElement('div'));
  const editor = createEditor(host, { files: { '/main.typ': main }, settings });
  let compiled = '';
  preview.textStyles = async (path, ranges, text) => (text === compiled ? { styles: engine.textStyles(path, ranges), grounds: engine.textGrounds(path, ranges), fonts: [] } : null);
  const compile = async () => {
    compiled = editor.files['/main.typ'] as string;
    engine.setSource('/main.typ', compiled);
    engine.compile('/main.typ');
    for (const listener of [...preview.rendered]) listener();
    await vi.waitFor(() => {});
    await new Promise((resolve) => setTimeout(resolve));
  };
  const root = host.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  const block = (text: string) => [...root.querySelectorAll<HTMLElement>('h1, p')].find((el) => el.textContent === text)!;
  const press = (label: string) => host.querySelector<HTMLElement>(`.zwf-toolbar [aria-label="${label}"]`)!.click();
  return { host, editor, compile, root, block, press };
}

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  preview.rendered.clear();
});

describe('document styles in the Visual editor', () => {
  it("shows headings and paragraphs as the document sets them once it is compiled, and leaves its text alone", async () => {
    const { editor, compile, root, block } = setup();
    expect(root.classList.contains('zwf-document-styles')).toBe(false);
    await compile();
    expect(root.classList.contains('zwf-document-styles')).toBe(true);
    expect(block('Title').style.fontSize).toBe('2.5em');
    expect(block('Title').style.fontWeight).toBe('700');
    expect(block('First paragraph.').style.fontSize).toBe('1em');
    expect(parseFloat(block('First paragraph.').style.marginBottom)).toBeGreaterThan(0);
    expect(editor.files['/main.typ'] as string).toBe(MAIN);
  });

  it('keeps the styles while typing, and gives a new block those of its kind before the next compile', async () => {
    const { compile, root, block } = setup();
    await compile();
    const { state } = root.editor;
    let end = 0;
    state.doc.descendants((node, pos) => {
      if (node.textContent === 'First paragraph.' && node.isTextblock) end = pos + node.nodeSize - 1;
    });
    root.editor.chain().setTextSelection(end).splitBlock().insertContent('New').run();
    expect(block('First paragraph.').style.fontSize).toBe('1em');
    expect(block('New').style.fontSize).toBe('1em');
    root.editor.commands.setNode('heading', { level: 1 });
    expect(block('New').style.fontSize).toBe('2.5em');
  });

  it('draws the ground of a styled block on the block, and the fills, lines and widths of a table on its cells', async () => {
    const { compile, root, editor } = setup({}, GROUNDS);
    await compile();
    const note = root.querySelector<HTMLElement>('.zwf-styles__block')!;
    expect(note.getAttribute('style')).toContain('padding:');
    expect(note.querySelector('p')!.getAttribute('style')).not.toContain('padding');
    const cells = [...root.querySelectorAll<HTMLElement>('td, th')];
    expect(cells.map((cell) => cell.style.getPropertyValue('--zwf-document-styles-ground') !== '')).toEqual([true, true, false, false]);
    expect(cells.every((cell) => parseFloat(cell.style.getPropertyValue('--zwf-visual-column-width')) > 1)).toBe(true);
    expect(editor.files['/main.typ']).toBe(GROUNDS);
  });

  it('resizes a column in one undo step', async () => {
    const { compile, root, editor, host, press } = setup({}, '#table(columns: 2, [a], [b])\n');
    await compile();
    const cell = root.querySelector('td')!;
    cell.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    const send = (target: EventTarget, type: string, x: number) => target.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true }));
    send(cell, 'mousemove', 98);
    const handle = host.querySelector<HTMLElement>('.zwf-tables__edge')!;
    send(handle, 'pointerdown', 100);
    for (const x of [120, 160, 200]) send(handle, 'pointermove', x);
    send(handle, 'pointerup', 200);
    expect(editor.files['/main.typ']).toMatch(/^#table\(columns: \(\d+mm, auto\), \[a\], \[b\]\)\n$/);
    press('Undo');
    expect(editor.files['/main.typ']).toBe('#table(columns: 2, [a], [b])\n');
    expect(root.querySelector('td')!.getAttribute('style')).not.toContain('dragged');
  });

  it('shows the text as before when switched off, by the toolbar or the setting', async () => {
    const { compile, root, block, press } = setup();
    await compile();
    press('Document styles');
    await vi.waitFor(() => expect(root.classList.contains('zwf-document-styles')).toBe(false));
    expect(block('Title').style.fontSize).toBe('');
    press('Document styles');
    await vi.waitFor(() => expect(block('Title').style.fontSize).toBe('2.5em'));
    localStorage.clear();
    const off = setup({ 'documentStyles.show': false });
    await off.compile();
    expect(off.block('Title').style.fontSize).toBe('');
  });
});

describe('zoom of the Visual editor', () => {
  it('goes in steps with the buttons of the toolbar, which name it, and is kept for the next visit', async () => {
    const { host, press } = setup();
    const zoom = (within: HTMLElement) => within.querySelector('.zwf-toolbar [aria-label="Zoom to 100%"]')!.textContent;
    expect(zoom(host)).toBe('100%');
    press('Zoom in');
    await vi.waitFor(() => expect(zoom(host)).toBe('110%'));
    expect(zoom(setup().host)).toBe('110%');
    press('Zoom to 100%');
    await vi.waitFor(() => expect(zoom(host)).toBe('100%'));
  });
});
