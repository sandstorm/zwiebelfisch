// Tests for markers.ts.
import { describe, expect, it } from 'vitest';
import { calculateMarkerFunctionsChange, definesAnnotated, imageCallRange, imageMarkers, MARKER_FUNCTIONS, nextMarker, withMarkers } from './markers';

const ANNOTATED = '#annotated(image("a.png", width: 50%), (12%, 20.5%), (1%,2%))';

describe('markers on an image', () => {
  it('reads the markers of `annotated(image(..), ..)`, in order', () => {
    expect(imageMarkers(ANNOTATED)).toEqual([
      { x: 12, y: 20.5 },
      { x: 1, y: 2 },
    ]);
    expect(imageMarkers('annotated(image("a.png"), (5%, 6%))')).toEqual([{ x: 5, y: 6 }]);
    expect(imageMarkers('#image("a.png")')).toEqual([]);
  });

  it('finds the image call: all of a plain call, the first argument of an annotated one', () => {
    expect(imageCallRange('#image("a.png")')).toEqual({ from: 0, to: 15 });
    const range = imageCallRange(ANNOTATED)!;
    expect(ANNOTATED.slice(range.from, range.to)).toBe('image("a.png", width: 50%)');
    const code = 'annotated(image("a.png"), (5%, 6%))';
    const inCode = imageCallRange(code)!;
    expect(code.slice(inCode.from, inCode.to)).toBe('image("a.png")');
  });

  it('is no image with anything but markers after the image, or no image first', () => {
    for (const src of [
      '#annotated(image("a.png"), (5pt, 6%))',
      '#annotated(image("a.png"), (5%,))',
      '#annotated(image("a.png"), x)',
      '#annotated(rect(), (5%, 6%))',
      '#annotated(image("a.png"), (5%, 6%)',
      '#annotated(image("a.png"))[x]',
    ]) {
      expect(imageCallRange(src), src).toBeNull();
      expect(withMarkers(src, [{ x: 1, y: 1 }]), src).toBe(src);
    }
  });

  it('wraps a plain call in `annotated(..)`, keeping the `#` of a block in front', () => {
    expect(withMarkers('#image("a.png")', [{ x: 12.4, y: 80 }])).toBe('#annotated(image("a.png"), (12%, 80%))');
    expect(withMarkers('image("a.png")', [{ x: 1, y: 2 }])).toBe('annotated(image("a.png"), (1%, 2%))');
  });

  it('rewrites only the marker list of an annotated call', () => {
    expect(withMarkers(ANNOTATED, [{ x: 3, y: 4 }])).toBe('#annotated(image("a.png", width: 50%), (3%, 4%))');
    const multiline = 'annotated(\n  image("a.png"),\n  (5%, 6%),\n)';
    expect(withMarkers(multiline, [{ x: 5, y: 6 }, { x: 7, y: 8 }])).toBe('annotated(\n  image("a.png"), (5%, 6%), (7%, 8%),\n)');
  });

  it('is the image call alone again without markers', () => {
    expect(withMarkers(ANNOTATED, [])).toBe('#image("a.png", width: 50%)');
    expect(withMarkers('annotated(image("a.png"), (5%, 6%))', [])).toBe('image("a.png")');
    expect(withMarkers('#image("a.png")', [])).toBe('#image("a.png")');
  });

  it('keeps positions on the image: 0 to 100%', () => {
    expect(withMarkers('#image("a.png")', [{ x: -5, y: 140 }])).toBe('#annotated(image("a.png"), (0%, 100%))');
  });

  it('puts a new marker in the middle, past the ones there', () => {
    expect(nextMarker([])).toEqual({ x: 50, y: 50 });
    expect(nextMarker([{ x: 50, y: 50 }])).toEqual({ x: 58, y: 58 });
  });
});

describe('the marker functions', () => {
  it('appends them after a blank line and recognises them', () => {
    expect(calculateMarkerFunctionsChange('').insert).toBe(MARKER_FUNCTIONS);
    expect(calculateMarkerFunctionsChange('#let x = 1').insert).toBe(`\n\n${MARKER_FUNCTIONS}`);
    expect(calculateMarkerFunctionsChange('#let x = 1\n').insert).toBe(`\n${MARKER_FUNCTIONS}`);
    expect(definesAnnotated(MARKER_FUNCTIONS)).toBe(true);
    expect(definesAnnotated('#let annotate(x) = x')).toBe(false);
  });
});
