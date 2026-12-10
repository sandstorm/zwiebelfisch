// Tests for completing file paths in Typst strings (path-completion.ts).
import { CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { ProjectPath } from '../../../core/paths/paths';
import { pathCompletion } from './path-completion';

const FILES = ['/main.typ', '/chapters/auth.typ', '/chapters/intro.typ', '/chapters/logo.png', '/data.json', '/refs.bib'].map((path) => ProjectPath.of(path));

/** The completion at `|` in `text`, written in `file`. */
function complete(text: string, file = '/chapters/intro.typ'): { from: number; to: number; labels: string[] } | null {
  const pos = text.indexOf('|');
  const state = EditorState.create({ doc: text.replace('|', ''), extensions: pathCompletion(() => FILES, () => ProjectPath.of(file)) });
  const [source] = state.languageDataAt<CompletionSource>('autocomplete', pos);
  const result = source(new CompletionContext(state, pos, true)) as CompletionResult | null;
  return result && { from: result.from, to: result.to!, labels: result.options.map((option) => option.label) };
}

describe('path completion', () => {
  it('offers the other Typst files in `#include` and `#import` strings, relative to the file or from the root', () => {
    expect(complete('#include "|"')?.labels).toEqual(['/main.typ', 'auth.typ']);
    expect(complete('#include "|"', '/main.typ')?.labels).toEqual(['chapters/auth.typ', 'chapters/intro.typ']);
    expect(complete('#import "au|": x')?.labels).toEqual(['/main.typ', 'auth.typ']);
  });

  it('replaces the whole string, also an unclosed one', () => {
    expect(complete('#include "ch|apters/x.typ"', '/main.typ')).toMatchObject({ from: 10, to: 24 });
    expect(complete('#include "chap|', '/main.typ')).toMatchObject({ from: 10, to: 14 });
    expect(complete('#image("lo|\nmore')).toMatchObject({ from: 8, to: 10, labels: ['logo.png'] });
  });

  it('offers the files a function reads by their ending', () => {
    expect(complete('#image("|")')?.labels).toEqual(['logo.png']);
    expect(complete('#bibliography("|")')?.labels).toEqual(['/refs.bib']);
    expect(complete('#let d = json("|")')?.labels).toEqual(['/data.json']);
    expect(complete('#read("|")')?.labels).toHaveLength(5);
  });

  it('offers nothing outside path strings and for packages', () => {
    expect(complete('#include |')).toBeNull();
    expect(complete('#text("|")')).toBeNull();
    expect(complete('#import "@preview/|"')).toBeNull();
    expect(complete('#import "@preview/|')).toBeNull();
  });
});
