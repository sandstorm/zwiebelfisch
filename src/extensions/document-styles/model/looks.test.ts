// Tests for looks.ts.
import { describe, expect, it } from 'vitest';
import { PageIndex, Pt, type TextStyle } from '../../../core/typst-engine/typst-engine';
import { documentLooks, type TextBlock } from './looks';

const at = (page: number, y: number) => ({ page: PageIndex.of(page), y: Pt.of(y) });
const style = (size: number, y: number, more: Partial<TextStyle> = {}): TextStyle => ({
  family: 'Inter', size: Pt.of(size), weight: 400, italic: false, fill: '#000000', emphasized: false, first: at(0, y), last: at(0, y), pitch: null, ...more,
});
const block = (kind: string, follows = true, length = 10): TextBlock => ({ kind, follows, length });
const HEADING = 'doc/heading1';
const PARAGRAPH = 'doc/paragraph';

describe('documentLooks', () => {
  it('sizes the text as the paragraphs, times the zoom, and the blocks in relation to it', () => {
    const looks = documentLooks([block(HEADING, false, 500), block(PARAGRAPH)], [style(20, 50, { weight: 700 }), style(10, 80)])!;
    expect(looks.root).toContain('font-size:calc(10pt * var(--zwf-visual-zoom, 1))');
    expect(looks.root).toContain('font-family:"zwf-document Inter","Inter"');
    expect(looks.blocks[0]).toContain('font-weight:700');
    expect(looks.blocks[0]).toContain('font-size:2em');
    expect(looks.blocks[1]).toContain('font-size:1em');
  });

  it('spaces two blocks as their lines are apart on the page', () => {
    const looks = documentLooks([block(PARAGRAPH, false), block(PARAGRAPH)], [style(10, 100), style(10, 120)])!;
    // 20pt from baseline to baseline, 13pt of them the line height
    expect(looks.blocks[0]).toContain('margin-bottom:0.7em');
    expect(looks.blocks[1]).toContain('margin-top:0');
  });

  it('spaces blocks on two pages as others of their kinds, and leaves the space beside a box alone', () => {
    const looks = documentLooks(
      [block(PARAGRAPH, false), block(PARAGRAPH), block(PARAGRAPH), block(PARAGRAPH, false)],
      [style(10, 100), style(10, 120), style(10, 20, { first: at(1, 20), last: at(1, 20) }), style(10, 90, { first: at(1, 90), last: at(1, 90) })],
    )!;
    expect(looks.blocks[1]).toContain('margin-bottom:0.7em');
    expect(looks.blocks[2]).not.toContain('margin-bottom');
    expect(looks.blocks[3]).not.toContain('margin');
  });

  it('leaves the space alone where something the editor does not show stands between', () => {
    const looks = documentLooks([block(PARAGRAPH, false), block(PARAGRAPH)], [style(10, 100), style(10, 400)])!;
    expect(looks.blocks[0]).not.toContain('margin');
  });

  it('takes the line height of blocks with several lines, for all of the same look', () => {
    const looks = documentLooks([block(PARAGRAPH, false), block(PARAGRAPH, false)], [style(10, 100, { pitch: Pt.of(20) }), style(10, 300)])!;
    expect(looks.blocks[1]).toContain('line-height:2;');
  });

  it('gives a block without a style the look of its kind', () => {
    const looks = documentLooks([block(HEADING, false), block(PARAGRAPH, false), block(HEADING, false)], [style(20, 50), style(10, 80), null])!;
    expect(looks.blocks[2]).toBe(looks.blocks[0]);
    expect(looks.kinds.get(HEADING)).toBe(looks.blocks[0]);
  });

  it('colors text, but not black (the editor\'s own, also in the dark) nor what is too bright for its ground', () => {
    const color = (fill: string | null) => /color:/.test(documentLooks([block(PARAGRAPH)], [style(10, 1, { fill })])!.root);
    expect([color('#cc0000'), color('#0f4a60'), color('#000000'), color('#222222'), color('#ffffff'), color(null)]).toEqual([true, true, false, false, false, false]);
  });

  it('is null when the document draws none of the text', () => {
    expect(documentLooks([block(PARAGRAPH)], [null])).toBeNull();
    expect(documentLooks([], [])).toBeNull();
  });
});
