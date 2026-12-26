// Tests for typst-style-index.ts (TypstStyleIndex) and new-style.ts (calculateNewStyleChange).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Project } from '../../../core/project/project';
import { scanStyles } from './discover';
import { calculateNewStyleChange } from './new-style';
import { TypstStyleIndex } from './typst-style-index';
import { ProjectPath } from '../../../core/paths/paths';
import { SourceOffset } from '../../../core/typst-document/typst-document';

const path = ProjectPath.of;
/** The pause in typing after which an index tells what changed. */
const pause = () => vi.runAllTimers();

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const STYLES = '/// @style block Note\n#let note(body) = block(body)\n';

function setup(files: Record<string, string> = {}) {
  const project = new Project(path('/main.typ'), { '/main.typ': '= Doc\n', '/styles.typ': STYLES, ...files });
  const index = new TypstStyleIndex(project);
  return { project, index };
}

describe('TypstStyleIndex', () => {
  it('collects the styles of every Typst file, with the file they are declared in, in the project\'s order', () => {
    const project = new Project(path('/main.typ'), {
      '/main.typ': '= Doc\n',
      '/styles.typ': STYLES,
      '/more/terms.typ': '/// @style inline Term\n#let term(body) = emph(body)\n',
      '/logo.png': new Uint8Array([1]),
    });
    expect(new TypstStyleIndex(project).styles().map((s) => [s.name, s.path])).toEqual([
      ['term', '/more/terms.typ'],
      ['note', '/styles.typ'],
    ]);
  });

  it('lists the project styles and tells listeners when the list changes, not on every edit', () => {
    const { project, index } = setup();
    expect(index.styles()).toEqual([{ name: 'note', kind: 'block', label: 'Note', path: path('/styles.typ') }]);
    const listener = vi.fn();
    index.onDidChange(listener);
    project.document(path('/main.typ'))!.setText('= Doc\n\nText\n', 'test');
    pause();
    expect(listener).not.toHaveBeenCalled();
    project.document(path('/styles.typ'))!.setText(`${STYLES}/// @style inline Key\n#let key(body) = strong(body)\n`, 'test');
    pause();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(index.styles().map((s) => s.name)).toEqual(['note', 'key']);
    project.apply({ kind: 'delete', path: path('/styles.typ') });
    expect(index.styles()).toEqual([]);
  });

  it("imports a style into a document relative to its path, once; not into the style's own file", () => {
    const { project, index } = setup({ '/chapters/one.typ': 'Text\n' });
    const [note] = index.styles();
    const chapter = project.document(path('/chapters/one.typ'))!;
    expect(index.calculateImportChange(chapter, note, SourceOffset.of(0))).toEqual({ from: 0, to: 0, insert: '#import "/styles.typ": note\n\n' });
    const main = project.document(path('/main.typ'))!;
    expect(index.calculateImportChange(main, note, SourceOffset.of(0))).toEqual({ from: 0, to: 0, insert: '#import "styles.typ": note\n\n' });
    main.setText('\n= Doc\n', 'test');
    expect(index.calculateImportChange(main, note, SourceOffset.of(0))).toEqual({ from: 0, to: 0, insert: '#import "styles.typ": note\n' });
    main.setText('#import "styles.typ": note\n#note[x]\n', 'test');
    expect(index.calculateImportChange(main, note, SourceOffset.of(30))).toBeNull();
    const own = project.document(path('/styles.typ'))!;
    expect(index.calculateImportChange(own, note, SourceOffset.of(STYLES.length))).toBeNull();
  });
});

describe('TypstStyleIndex.homeFile (where New style… adds one)', () => {
  it('is the file declaring the most styles, else /styles.typ', () => {
    const helpers = '/// @style block A\n#let a(body) = body\n/// @style inline B\n#let b(body) = body\n';
    const { index } = setup({ '/helpers.typ': helpers });
    expect(index.homeFile()).toBe(path('/helpers.typ'));
    const none = new TypstStyleIndex(new Project(path('/main.typ'), { '/main.typ': '' }));
    expect(none.homeFile()).toBe(path('/styles.typ'));
  });
});

/** `text` with the new style appended, and where its definition is. */
function newStyle(text: string, label?: string): { text: string; from: number; to: number } {
  const { change, definition } = calculateNewStyleChange(text, label);
  return { text: text.slice(0, change.from) + change.insert + text.slice(change.to), ...definition };
}

describe('calculateNewStyleChange', () => {
  it('appends a declared block style with a free name, and says where it is', () => {
    const first = newStyle('');
    expect(scanStyles(first.text)).toEqual([{ name: 'new-style', kind: 'block', label: 'New style' }]);
    expect(first.text.slice(first.from, first.to)).toMatch(/^\/\/\/ @style block New style\n#let new-style\(body\) = /);
    const second = newStyle(first.text);
    expect(scanStyles(second.text).map((s) => [s.name, s.label])).toEqual([['new-style', 'New style'], ['new-style-2', 'New style 2']]);
    expect(second.text.startsWith(`${first.text}\n`)).toBe(true);
  });

  it('names the function after the label the user gave', () => {
    const added = newStyle('#let note(body) = body\n', 'Note');
    expect(scanStyles(added.text)).toEqual([{ name: 'note-2', kind: 'block', label: 'Note 2' }]);
    expect(scanStyles(newStyle('', ' Side box! ').text)).toEqual([{ name: 'side-box', kind: 'block', label: 'Side box!' }]);
    expect(scanStyles(newStyle('', '2 columns').text).map((style) => style.name)).toEqual(['style-2-columns']);
  });
});
