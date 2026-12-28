import type { Extension as CodeExtension } from '@codemirror/state';
import { Editor } from '@tiptap/core';
import type { Node, Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, vi } from 'vitest';
import { Disposable } from '../core/disposable/disposable';
import { EventEmitter } from '../core/event-emitter/event-emitter';
import { ProjectPath } from '../core/paths/paths';
import type { FileChange, FileContent, Project } from '../core/project/project';
import { SourceOffset, type TypstDocument } from '../core/typst-document/typst-document';
import { alignment } from '../extensions/alignment/alignment';
import { blockGaps } from '../extensions/block-gaps/block-gaps';
import { blockHandle as blockHandleExtension } from '../extensions/block-handle/block-handle';
import { clipboard } from '../extensions/clipboard/clipboard';
import { tabKeys } from '../extensions/tab-keys/tab-keys';
import { undoRedo } from '../extensions/undo-redo/undo-redo';
import { figures } from '../extensions/figures/figures';
import { headings } from '../extensions/headings/headings';
import { lists } from '../extensions/lists/lists';
import { markup } from '../extensions/markup/markup';
import { math } from '../extensions/math/math';
import { outline } from '../extensions/outline/outline';
import { pageLayout } from '../extensions/page-layout/page-layout';
import { tables } from '../extensions/tables/tables';
import { images } from '../extensions/images/images';
import { renderedBoxes } from '../extensions/rendered-boxes/rendered-boxes';
import { type CommandContribution, CommandsHost, type MenuItem } from '../hosts/commands/commands';
import { LanguagesHost } from '../hosts/languages/languages';
import type { SourceEditorContributions } from '../hosts/source-editor/source-editor';
import type { PreviewContributions } from '../hosts/preview/preview';
import { VisualEditor, VisualEditorHost, type VisualEditorContributions, type VisualEditorOptions } from '../hosts/visual-editor/visual-editor';
import { attachGrammar, createSchema, documentExtensions, posToSource, serializeToTypst, parseTypst as parseTypstWith, sourceToPos } from '../hosts/visual-editor/typst-conversion/typst-conversion';
import type { InputBoxOptions, MessageItem, QuickPickItem, QuickPickOptions, WindowApi } from '../hosts/window/window';
import type { Extension, ExtensionContext } from '../hosts/extension-host/extension-host';
import type { Workspace } from '../hosts/extension-host/workspace/workspace';

/**
 * The schema of a Visual editor with the built-ins configured from `options`.
 *
 * testing/ puts the built-in extensions together for an extension's tests that need the others (a figure holds a
 * table or an image). It offers this schema, a Visual editor with the built-ins activated in a test's extension
 * context, and helpers for a parsed document (apply an edit, find text, check the position map exhaustively).
 * Only `*.test.ts` files may import it.
 */
export function schemaWith(options: TestEditorOptions = {}): Schema {
  return schemaFrom(contributions(options));
}

/** The schema of a Visual editor with only `list` (built-in constructs or features), activated in that order. */
export function schemaOf(list: readonly Extension[]): Schema {
  return schemaFrom(activate(list));
}

function schemaFrom(registry: VisualEditorHost): Schema {
  const { nodes, marks } = registry.contributed();
  return createSchema(nodes, marks);
}

/** The path of the document a test editor shows, in the test's project. */
export const TEST_DOCUMENT_PATH = ProjectPath.of('/main.typ');

/**
 * What a test gives a Visual editor: the parts of the extension context the built-ins use (the project's files, the preview's
 * snippets, the document links, the window's prompts), and the contributions under test.
 */
export interface TestEditorOptions {
  /** The project's other files (images as bytes), by path; the editor's document is `TEST_DOCUMENT_PATH`. Default: none. */
  files?: Readonly<Record<string, FileContent>>;
  /** How the editor shows its document; default: as `TEST_DOCUMENT_PATH`, editable. */
  visualEditor?: VisualEditorOptions;
  /** Applies a change (an uploaded image): resolves to why it was refused, or null. Default: the file is added. */
  applyEdit?(change: FileChange): Promise<string | null>;
  /** The preview's compiled snippets of the document (raw boxes show them) and heading numbers (default: none), and when they change. */
  preview?: Partial<Pick<PreviewContributions, 'snippet' | 'headingNumbers' | 'onDidRender'>>;
  /** What the user answers when the editor asks (link URL, image, alt text, …); default: every question cancelled. */
  prompts?: TestPrompts;
  /** The extensions under test, activated after the built-ins (as the widget's features are). */
  contributions?: readonly Extension[];
  /** The CodeMirror extensions of the raw boxes' code (the widget's: those for `editor: 'rawBox'`); default: none. */
  rawBoxCodeMirrorExtensions?: CodeExtension;
}

/**
 * The window's input box, quick pick and messages in a test: each question takes the next of `answers` (an input
 * box the text, a quick pick the label of the item or its index; undefined cancels), and `asked` / `told` keep what
 * was asked and said.
 */
export class TestPrompts implements Pick<WindowApi, 'showInputBox' | 'showQuickPick' | 'showErrorMessage'> {
  readonly answers: (string | number | undefined)[] = [];
  readonly asked: { options?: InputBoxOptions | QuickPickOptions; items?: readonly (string | QuickPickItem)[] }[] = [];
  readonly told: string[] = [];

  /** Adds answers to the questions to come. */
  answer(...answers: (string | number | undefined)[]): this {
    this.answers.push(...answers);
    return this;
  }

  showInputBox = async (options?: InputBoxOptions): Promise<string | undefined> => {
    this.asked.push({ options });
    const answer = this.answers.shift();
    return answer === undefined ? undefined : String(answer);
  };

  showQuickPick = (async (items: readonly (string | QuickPickItem)[] | Promise<readonly (string | QuickPickItem)[]>, options?: QuickPickOptions) => {
    const list = await items;
    this.asked.push({ options, items: list });
    const answer = this.answers.shift();
    if (typeof answer === 'number') return list[answer];
    return list.find((item) => (typeof item === 'string' ? item : item.label) === answer);
  }) as WindowApi['showQuickPick'];

  showErrorMessage = async <T extends string | MessageItem>(message: string): Promise<T | undefined> => {
    this.told.push(message);
    return undefined;
  };
}

/**
 * The window's menus in a test (`registerMenuItem`, `getMenuItems`, `onDidChangeMenu`): the entries whose `when`
 * holds, sorted as the window sorts them (group `navigation` first, the others by name, then `order`, then
 * registration order), with their declared command's title and icon unless their own.
 */
class TestMenus implements Pick<WindowApi, 'registerMenuItem' | 'getMenuItems' | 'onDidChangeMenu'> {
  private readonly items: { menuId: string; item: MenuItem<any> }[] = [];
  private readonly declared = new Map<string, CommandContribution>();
  private readonly changed = new EventEmitter<string>();
  readonly onDidChangeMenu = this.changed.event;

  declareCommands(commands: readonly CommandContribution[] = []): void {
    for (const command of commands) this.declared.set(command.command, command);
  }

  registerMenuItem = <C extends object>(menuId: string, registered: MenuItem<C>): Disposable => {
    const declared = this.declared.get(registered.command);
    const item = { ...registered, title: registered.title ?? declared?.title ?? registered.command, icon: registered.icon ?? declared?.icon };
    const entry = { menuId, item };
    this.items.push(entry);
    this.changed.fire(menuId);
    return new Disposable(() => {
      this.items.splice(this.items.indexOf(entry), 1);
      this.changed.fire(menuId);
    });
  };

  getMenuItems = <C extends object>(menuId: string, context: C = {} as C): readonly MenuItem<C>[] => {
    const rank = (item: MenuItem<C>) => (item.group === 'navigation' ? '' : `~${item.group ?? ''}`);
    return this.items
      .filter((entry) => entry.menuId === menuId && (entry.item.when?.(context) ?? true))
      .map((entry): MenuItem<C> => entry.item)
      .sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0) || (a.order ?? 0) - (b.order ?? 0));
  };
}

// after TestPrompts and TestMenus: making the schema activates the built-ins, which get prompts and menus
/** The schema of a Visual editor with the built-ins. */
export const schema: Schema = schemaWith();

/** `source` parsed with `withSchema` (default: the built-ins' `schema`). */
export const parseTypst = (source: string, withSchema: Schema = schema): Node => parseTypstWith(source, withSchema);

/** A Visual editor of `document` with the built-ins configured from `options`. */
export function createVisualEditor(parent: HTMLElement, document: TypstDocument, options: TestEditorOptions = {}): VisualEditor {
  return new VisualEditor(parent, document, contributions(options), { path: () => TEST_DOCUMENT_PATH, ...options.visualEditor });
}

/**
 * A Tiptap editor of `source` with the built-ins configured from `options` (their schema and commands, without the
 * Visual editor's node views and toolbar): for tests of a construct's commands. Needs a DOM (jsdom).
 */
export function createEditor(source: string, options: TestEditorOptions = {}): Editor {
  const { nodes, marks } = contributions(options).contributed();
  const editor = new Editor({ extensions: documentExtensions(nodes, marks), injectCSS: false });
  attachGrammar(editor.schema, nodes, marks);
  editor.view.updateState(EditorState.create({ schema: editor.schema, doc: parseTypstWith(source, editor.schema), plugins: editor.state.plugins }));
  return editor;
}

/** The built-ins and `options.contributions`, activated. */
function contributions(options: TestEditorOptions): VisualEditorHost {
  return activate([...builtins(), ...(options.contributions ?? [])], options);
}

/**
 * `contributions` activated in order, for their Visual-editor contributions, with an extension context made from
 * `options`: a project of `TEST_DOCUMENT_PATH` and `options.files`, a preview with `options.preview`'s snippets,
 * the window's `options.prompts` (default: every question cancelled) and `options.applyEdit`, real commands (with the
 * extensions' declared keys) and menus (the Visual editor's toolbar shows them).
 * Looking up another extension finds none. The languages are a real registry (the clipboard's paste edits take part in a paste); other registrations than the
 * Visual editor's (style sheets, editors, CodeMirror extensions) are accepted and ignored.
 */
function activate(contributions: readonly Extension[], options: TestEditorOptions = {}): VisualEditorHost {
  const { visualEditor, commands, window: menus } = testHosts(options);
  const { registerMenuItem, getMenuItems, onDidChangeMenu } = menus;
  const own = testContext(options);
  const window = { ...own.window, registerMenuItem, getMenuItems, onDidChangeMenu, registerStyleSheet: ignored, open: () => {} };
  const context = { visualEditor, subscriptions: [], extensions: { getExtension: () => undefined }, ...own, window, commands };
  for (const contribution of contributions) {
    commands.declareCommands(contribution.contributes?.commands);
    menus.declareCommands(contribution.contributes?.commands);
    commands.declareKeybindings(contribution.contributes?.keybindings);
    contribution.activate(context as unknown as ExtensionContext);
  }
  return visualEditor;
}

/**
 * A Visual editor host whose toolbar shows the menus of `window` and runs the commands of `commands`, as the
 * widget's does: for tests that register its contributions themselves.
 */
export function testHosts(options: Pick<TestEditorOptions, 'rawBoxCodeMirrorExtensions'> = {}): {
  visualEditor: VisualEditorHost;
  commands: CommandsHost;
  window: Pick<WindowApi, 'registerMenuItem' | 'getMenuItems' | 'onDidChangeMenu'> & Pick<TestMenus, 'declareCommands'>;
} {
  const menus = new TestMenus();
  // keys go to the widget's root: a detached element (jsdom), or nothing to listen to (node)
  const root = typeof document === 'undefined' ? (new EventTarget() as HTMLElement) : document.createElement('div');
  const commands = new CommandsHost(root);
  const visualEditor = new VisualEditorHost({
    rawBoxCodeMirrorExtensions: () => options.rawBoxCodeMirrorExtensions ?? [],
    menus: {
      getMenuItems: (menuId, context) => menus.getMenuItems(menuId, context),
      onDidChangeMenu: menus.onDidChangeMenu,
      executeCommand: (command, ...args) => commands.executeCommand(command, ...args),
      keybindingLabel: (command) => commands.keybindingLabel(command),
    },
  });
  return { visualEditor, commands, window: menus };
}

/** The parts of an extension context the built-ins use, made from `options`. */
function testContext(options: TestEditorOptions) {
  const project = testProject(options);
  const prompts = options.prompts ?? new TestPrompts();
  const added = async (change: FileChange) => (change.kind === 'create' && project.add(change.path, change.content), null);
  return {
    project,
    window: {
      registerEditorProvider: ignored,
      showInputBox: prompts.showInputBox,
      showQuickPick: prompts.showQuickPick,
      showErrorMessage: prompts.showErrorMessage,
    } satisfies Partial<WindowApi>,
    workspace: { applyEdit: options.applyEdit ?? added, registerFileSystemProvider: ignored } satisfies Partial<Workspace>,
    // real: the clipboard's paste edit provider takes part in pastes
    languages: new LanguagesHost(),
    sourceEditor: { registerCodeMirrorExtension: ignored } satisfies Partial<SourceEditorContributions>,
    preview: testPreview(options),
  };
}

/** A project holding the editor's document (whatever document it is) and `options.files`. */
function testProject(options: TestEditorOptions): Pick<Project, 'pathOf' | 'paths' | 'has' | 'content'> & { add(path: ProjectPath, content: FileContent): void } {
  const files = new Map(Object.entries(options.files ?? {}).map(([path, content]) => [ProjectPath.of(path), content]));
  return {
    pathOf: () => TEST_DOCUMENT_PATH,
    paths: () => [TEST_DOCUMENT_PATH, ...files.keys()],
    has: (path) => path === TEST_DOCUMENT_PATH || files.has(path),
    content: (path) => files.get(path),
    add: (path, content) => void files.set(path, content),
  };
}

/** A registration the test context accepts and ignores. */
function ignored(): Disposable {
  return new Disposable(() => {});
}

function testPreview(options: TestEditorOptions): Pick<PreviewContributions, 'snippet' | 'headingNumbers' | 'onDidRender'> {
  const none = async () => null;
  return { snippet: none, headingNumbers: none, onDidRender: new EventEmitter<void>().event, ...options.preview };
}

// jsdom has no object URLs: the images' renderer shows the files a test gives as `blob:test/<n>`
if (typeof URL.createObjectURL !== 'function') {
  let next = 0;
  Object.assign(URL, { createObjectURL: () => `blob:test/${next++}`, revokeObjectURL: () => {} });
}

/** The built-in extensions with Visual-editor contributions, in the order the widget activates them. */
export function builtins(): Extension[] {
  return [markup(), math(), headings(), tables(), images(), figures(), renderedBoxes(), outline(), pageLayout(), lists(), alignment(), blockHandleExtension(), blockGaps(), tabKeys(), undoRedo(), clipboard()];
}

/**
 * A test's extension that registers `register`'s Visual-editor contributions (a feature's part, without its
 * extension); `context` for its commands and menu entries.
 */
export function visualEditorExtension(register: (visualEditor: VisualEditorContributions, context: ExtensionContext) => { dispose(): unknown }): Extension {
  return { id: 'test', activate: (context) => void context.subscriptions.push(register(context.visualEditor, context)) };
}

/** Types `text` character by character at the selection, as the browser would (text input handlers and input rules run). */
export function type(editor: Editor, text: string): void {
  const { view } = editor;
  for (const char of text) {
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(char, from, to);
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, char, insert))) view.dispatch(insert());
  }
}

/**
 * `button` as the user reaches it: the toolbar menu holding it (Insert ▾, Align ▾) opened first. A menu's items show
 * their state (pressed, disabled) only while it is open.
 */
export function opened(button: HTMLButtonElement): HTMLButtonElement {
  const trigger = button.closest('.zwf-toolbar__menu')?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
  return button;
}

/**
 * The grip the Visual editor shows beside the block at document position `pos` of `view` (the built-in
 * `block-handle`), as the pointer moving beside the block shows it. jsdom has no layout: for that move, each node's
 * DOM is laid out by its positions (its top 10px per position, as tall as its size), the pointer at the block's top.
 */
export function blockHandle(view: EditorView, pos: number): HTMLElement {
  const laidOut = new Map<unknown, DOMRect>();
  view.state.doc.descendants((node, at) => {
    laidOut.set(view.nodeDOM(at), new DOMRect(0, at * 10, 100, node.nodeSize * 10));
  });
  const measure = Element.prototype.getBoundingClientRect;
  const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return laidOut.get(this) ?? measure.call(this);
  });
  try {
    view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientY: pos * 10 }));
  } finally {
    rects.mockRestore();
  }
  return view.dom.parentElement!.querySelector<HTMLElement>('.zwf-block-handle')!;
}

/**
 * The browser starting a drag of `source` (the element it drags: a `draggable` one, like a block's grip). jsdom has
 * no drag events and no layout: a plain event with a stand-in `dataTransfer`, at (0, 0).
 */
export function dragStart(source: Element): void {
  source.dispatchEvent(dragEvent('dragstart'));
}

/** What was dragged dropped on `target`, at the document position `pos` of `view` (jsdom cannot tell it from coordinates). */
export function drop(view: EditorView, target: Element, pos: number): void {
  const posAtCoords = vi.spyOn(view, 'posAtCoords').mockReturnValue({ pos, inside: -1 });
  try {
    target.dispatchEvent(dragEvent('drop'));
  } finally {
    posAtCoords.mockRestore();
  }
}

function dragEvent(type: string): Event {
  const data = new Map<string, string>();
  const dataTransfer = {
    files: [],
    effectAllowed: 'all',
    clearData: () => data.clear(),
    setData: (f: string, v: string) => data.set(f, v),
    getData: (f: string) => data.get(f) ?? '',
    setDragImage: () => {},
  };
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer, clientX: 0, clientY: 0 });
}

/** `doc` after the transaction `change` builds on a fresh state of it. */
export function edit(doc: Node, change: (state: EditorState) => EditorState['tr']): Node {
  const state = EditorState.create({ doc });
  return state.apply(change(state)).doc;
}

/** Position just after the first occurrence of `text` in the visual doc. */
export function after(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text) + text.length;
  });
  if (found < 0) throw new Error(`"${text}" not found`);
  return found;
}

/** The position of the first node of type `name`, and the node. */
export function find(doc: Node, name: string): { node: Node; pos: number } {
  let found: { node: Node; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.type.name === name) found = { node, pos };
    return !found;
  });
  if (!found) throw new Error(`no ${name}`);
  return found;
}

/** Every position in `doc` whose next character is plain, visible text (not an atom or a decoded escape). */
function visibleChars(doc: Node): { pos: number; char: string }[] {
  const chars: { pos: number; char: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.isText && !node.marks.some((m) => m.type.name === 'typstSource')) {
      for (let i = 0; i < node.text!.length; i++) chars.push({ pos: pos + i, char: node.text![i] });
    }
  });
  return chars;
}

/** Checks the position map of `doc` exhaustively against its printed source (see editor/editor.typst-conversion.test.ts). */
export function expectPreciseMap(doc: Node): void {
  const source = serializeToTypst(doc);
  for (const { pos, char } of visibleChars(doc)) {
    const offset = posToSource(doc, pos);
    expect(source[offset], `char at position ${pos}`).toBe(char);
    expect(sourceToPos(doc, offset)).toBe(pos);
  }
  let previous = -1;
  for (let offset = 0; offset <= source.length; offset++) {
    const pos = sourceToPos(doc, SourceOffset.of(offset));
    expect(pos, `monotonic at offset ${offset}`).toBeGreaterThanOrEqual(previous);
    expect(pos).toBeLessThanOrEqual(doc.content.size);
    expect(sourceToPos(doc, posToSource(doc, pos)), `round trip of offset ${offset}`).toBe(pos);
    previous = pos;
  }
  previous = -1;
  for (let pos = 0; pos <= doc.content.size; pos++) {
    const offset = posToSource(doc, pos);
    expect(offset, `monotonic at position ${pos}`).toBeGreaterThanOrEqual(previous);
    expect(offset).toBeLessThanOrEqual(source.length);
    previous = offset;
  }
}

/** Small Typst texts, one per construct the built-in extensions show in the Visual editor, by name. For tests of the conversion. */
export const FIXTURES: Record<string, string> = {
  empty: '',
  plain: 'Hello world',
  trailingNewline: 'Hello world\n',
  leadingBlankLines: '\n\nHello',
  paragraphs: 'First paragraph\ncontinues here.\n\n\nSecond   paragraph.\n',
  marks: 'Sales were _good_ and *very \\* nice*, `code` and $x^2$.',
  headings: '= Title <intro>\n\n== Sub *bold*\n\nText\n',
  setRules: '#set page(margin: 2cm)\n#set text(lang: "de")\n\n= Report\n',
  lists: '- one\n- two\n  - nested\n+ first\n+ second\n\n1. explicit\n',
  breaks: 'Line one \\\nline two -- dash...\n',
  codeAndMath: '#let x = 1\n\n$ a + b $\n\n#figure(image("a.png"), caption: [Hi])\n\n```rust\nfn main() {}\n```\n',
  comments: '// a comment\nText /* inline */ more\n',
  unicode: 'Größe 😀 naïve\n',
  broken: '#set page(\n\n*unclosed\n',
  underline: 'An #underline[under *lined*] word, *#underline[x]*, #underline(stroke: red)[kept] #underline()[y] #underline[]\n',
  strike: 'A #strike[struck *out*] word, _#strike[x]_, #strike(stroke: 2pt)[kept] #strike()[y] #strike[]\n',
  highlight: 'A #highlight[marked _up_] word, #highlight(fill: blue)[kept] #highlight[#strike[both]] #highlight[a\n\nb]\n',
  links: 'See #link("https://typst.app")[the *site*] or https://typst.app/docs.\n#link("x")[] #link(url)[a]\n',
  images: '#image("img/logo.png", width: 50%)\n\nText #image("i.png") inline\n',
  tables: '#table(\n  columns: 2,\n  stroke: none,\n  [a], [*b* c],\n  [], [- x\n  - y],\n)\n\n#table(columns: 1, [one\n\ntwo])\n',
  rawTables: '#table(columns: (1fr, 1fr), [a], [b])\n\n#table(columns: 2, [a], [b], [c])\n\n#table(columns: 1, table.header[H], [a])\n',
  code: 'Use `x` and ``` `y` ``` or ```js a``` *`b`*.\n\n```rust\nfn main() {}\n```\n\n````\na```b\n````\n\n```\n```\n\n`a\nb` ``\n',
  outline: '#outline()\n\n#outline(title: [Contents], depth: 2)\n\nText #outline() inline\n',
  figures:
    '#figure(image("x.png", width: 50%), caption: [Some *caption*]) <fig:x>\n\n' +
    '#figure(\n  image("a.png", height: 2cm, fit: "contain", alt: "A"),\n  placement: top,\n' +
    '  caption: [ With #link("https://a.org")[a link] and `code` ],\n  kind: image,\n)\n<fig:y>\n\n' +
    '#figure(image("b.png"))\n\n#figure(image("c.png"), caption: [])<c>\n\n' +
    '#table(columns: 1, [#figure(image("t.png"), caption: [In a cell])])\n',
  rawFigures:
    '#figure([text], caption: [x])\n\n#figure(image("a.png"), caption: [a\n\nb])\n\n' +
    '#figure(table(columns: 1, [a], table.hline()))\n\n#figure(image(p), caption: [x])\n\n#figure(image("a.png")) <a> <b>\n',
};
