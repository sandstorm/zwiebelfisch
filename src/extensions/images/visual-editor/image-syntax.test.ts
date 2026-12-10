// Tests for image-syntax.ts: an image call's path and a new call.
import { describe, expect, it } from 'vitest';
import { PathReference } from '../../../core/paths/paths';
import { serializeToTypst } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { edit, expectPreciseMap, parseTypst, schema } from '../../../testing/testing';
import { imagePath, imageSource } from './image-syntax';

describe('image calls', () => {
  it('prints an image created in the editor', () => {
    const doc = edit(parseTypst('Text\n'), (s) =>
      s.tr.insert(s.doc.content.size, schema.nodes.image.create({ src: imageSource(PathReference.of('a "b".png')) })),
    );
    expect(serializeToTypst(doc)).toBe('Text\n\n#image("a \\"b\\".png")\n');
    expectPreciseMap(doc);
  });

  it('reads the path of an image source', () => {
    expect(imagePath('#image("img/a.png", width: 50%)')).toBe('img/a.png');
    expect(imagePath('#image("a\\"b.png")')).toBe('a"b.png');
    expect(imagePath('#image(x)')).toBeNull();
  });

  it('reads the image path of a figure body', () => {
    expect(imagePath('image("img/a.png", width: 50%)')).toBe('img/a.png');
  });

  it('reads an image with markers as an image, in a block and as a figure body, byte for byte', () => {
    for (const src of [
      '#annotated(image("a.png", width: 50%), (12%, 20%), (60%, 8%))\n',
      '#figure(\n  annotated(image("a.png"), (5%, 6%)),\n  caption: [Shot.],\n) <fig:shot>\n',
    ]) {
      const doc = parseTypst(src);
      expect(doc.child(0).type.name === 'image' || doc.child(0).child(0).type.name === 'image', src).toBe(true);
      expect(serializeToTypst(doc)).toBe(src);
      expectPreciseMap(doc);
    }
    expect(imagePath('#annotated(image("img/a.png"), (1%, 2%))')).toBe('img/a.png');
  });

  it('keeps an `annotated` call with anything but markers raw', () => {
    expect(parseTypst('#annotated(image("a.png"), (1pt, 2%))\n').child(0).type.name).toBe('rawBlock');
    expect(parseTypst('#annotated(rect(), (1%, 2%))\n').child(0).type.name).toBe('rawBlock');
  });
});
