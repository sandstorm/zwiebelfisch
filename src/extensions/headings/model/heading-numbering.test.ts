// Tests for heading-numbering.ts.
import { describe, expect, it } from 'vitest';
import { calculateNumberingToggle, numbersHeadings, withoutHeadingNumbering } from './heading-numbering';

describe('numbersHeadings', () => {
  it('reads the last numbering rule of the code', () => {
    expect(numbersHeadings('#set heading(numbering: "1.")')).toBe(true);
    expect(numbersHeadings('#set heading(numbering: "1.")\n#set heading(numbering: none)')).toBe(false);
    expect(numbersHeadings('#set heading(supplement: [Part])')).toBe(false);
  });
});

describe('withoutHeadingNumbering', () => {
  it('removes a rule that only sets the numbering, with its line', () => {
    expect(withoutHeadingNumbering('#set heading(numbering: "1.")')).toBe('');
    expect(withoutHeadingNumbering('#set page(width: 10cm)\n#set heading(numbering: "1.")\n#let x = 1')).toBe('#set page(width: 10cm)\n#let x = 1');
    expect(withoutHeadingNumbering('#set page(width: 10cm)\n#set heading(numbering: "1.")')).toBe('#set page(width: 10cm)');
  });

  it('keeps the other arguments of a rule', () => {
    expect(withoutHeadingNumbering('#set heading(numbering: "1.", supplement: [Part])')).toBe('#set heading(supplement: [Part])');
    expect(withoutHeadingNumbering('#set heading(outlined: false, numbering: (..n) => f(n, 1))')).toBe('#set heading(outlined: false)');
  });
});

describe('calculateNumberingToggle', () => {
  const toggle = (text: string) => {
    let result = text;
    for (const { from, to, insert } of [...calculateNumberingToggle(text)].reverse()) result = result.slice(0, from) + insert + result.slice(to);
    return result;
  };

  it('adds the set rule after the leading code', () => {
    expect(toggle('= A\n')).toBe('#set heading(numbering: "1.")\n\n= A\n');
    expect(toggle('#set page(width: 10cm)\n\n// setup\n#import "x.typ": y\n\n= A\n')).toBe(
      '#set page(width: 10cm)\n\n// setup\n#import "x.typ": y\n\n#set heading(numbering: "1.")\n\n= A\n',
    );
  });

  it('removes the numbering rules again: a block of its own, a line of a block, an argument', () => {
    expect(toggle('#set heading(numbering: "1.")\n\n= A\n')).toBe('= A\n');
    expect(toggle('#set page(width: 10cm)\n#set heading(numbering: "1.")\n\n= A\n')).toBe('#set page(width: 10cm)\n\n= A\n');
    expect(toggle('#set heading(numbering: "1.")\n#set page(width: 10cm)\n\n= A\n')).toBe('#set page(width: 10cm)\n\n= A\n');
    expect(toggle('= A\n\n#set heading(numbering: "1.")\n')).toBe('= A\n');
    expect(toggle('#set heading(numbering: "1.", supplement: [Part])\n\n= A\n')).toBe('#set heading(supplement: [Part])\n\n= A\n');
  });

  it('sees only top-level rules', () => {
    expect(toggle('#[#set heading(numbering: "1.")]\n\n= A\n')).toBe('#[#set heading(numbering: "1.")]\n\n#set heading(numbering: "1.")\n\n= A\n');
    expect(toggle('#set heading(numbering: none)\n\n= A\n')).toBe('#set heading(numbering: none)\n\n#set heading(numbering: "1.")\n\n= A\n');
  });
});
