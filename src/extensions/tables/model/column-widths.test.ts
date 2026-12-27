// Tests for column-widths.ts.
import { describe, expect, it } from 'vitest';
import { resizeColumn, trackLength } from './column-widths';

const MM = 72 / 25.4;

/** Drags the edge after column `index` by `mm`; the columns are 40 mm wide each. */
function drag(tracks: string[], index: number, mm: number) {
  const columns = resizeColumn(tracks.map((track) => ({ track, width: 40 * MM })), index, mm * MM);
  return { tracks: columns.map(({ track }) => track), widths: columns.map(({ width }) => Math.round(width / MM)) };
}

describe('resizeColumn', () => {
  it('shares anew what two fractions had together', () => {
    expect(drag(['1fr', '1fr', 'auto'], 0, 12)).toEqual({ tracks: ['1.3fr', '0.7fr', 'auto'], widths: [52, 28, 40] });
    expect(drag(['1fr', '1fr'], 0, 500).tracks).toEqual(['1.95fr', '0.05fr']);
  });

  it('gives the column beside a fraction the width: the fraction fills the rest', () => {
    expect(drag(['auto', '1fr'], 0, 5)).toEqual({ tracks: ['45mm', '1fr'], widths: [45, 35] });
    expect(drag(['1fr', 'auto'], 0, 5)).toEqual({ tracks: ['1fr', '35mm'], widths: [45, 35] });
  });

  it('gives the column left of the edge the width, and fractions elsewhere the rest', () => {
    expect(drag(['auto', 'auto'], 0, 5)).toEqual({ tracks: ['45mm', 'auto'], widths: [45, 40] });
    expect(drag(['auto', 'auto', '1fr'], 0, 5)).toEqual({ tracks: ['45mm', 'auto', '1fr'], widths: [45, 40, 35] });
    expect(drag(['auto', '1fr'], 1, -10).tracks).toEqual(['auto', '30mm']);
  });

  it('keeps the unit of a length, and writes millimetres for an expression', () => {
    expect(drag(['60pt', 'auto'], 0, 0).tracks).toEqual(['113pt', 'auto']);
    expect(drag(['4cm', 'auto'], 0, 5).tracks).toEqual(['4.5cm', 'auto']);
    expect(drag(['20%', 'auto'], 0, 20).tracks).toEqual(['30%', 'auto']);
    expect(drag(['10em', 'auto'], 0, 20).tracks).toEqual(['15em', 'auto']);
    expect(drag(['calc.max(1cm, 2cm)', 'auto'], 0, 5).tracks).toEqual(['45mm', 'auto']);
  });

  it('leaves a column wide enough to be seen', () => {
    expect(drag(['auto', 'auto'], 0, -500).tracks).toEqual(['4mm', 'auto']);
  });
});

it('trackLength knows lengths only', () => {
  expect(['10pt', '1in', '2em', '1fr', '30%', 'auto', '1pt + 2pt'].map((track) => trackLength(track, 10))).toEqual([10, 72, 20, null, null, null, null]);
});
