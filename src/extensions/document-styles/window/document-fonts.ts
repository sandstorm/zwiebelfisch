// The document's fonts for the browser. See documentStyles in ../document-styles.ts.
import type { DocumentFont } from '../../../hosts/preview/preview';
import { browserFamily } from '../model/looks';

/**
 * Makes the fonts a document uses known to the page `doc` (under `browserFamily`), until disposed. The browser downloads
 * Typst's own once text is shown in them; a file it cannot read (a collection) leaves the text in the next family.
 */
export class DocumentFonts {
  readonly #faces = new Map<string | Uint8Array, Map<string, FontFace>>();

  constructor(private readonly doc: Document) {}

  /** Adds those of `fonts` not there yet. */
  add(fonts: readonly DocumentFont[]): void {
    const FontFaceOfPage = this.doc.defaultView?.FontFace;
    // jsdom has none
    if (!FontFaceOfPage) return;
    for (const { family, weight, italic, source } of fonts) {
      const ofSource = this.#faces.get(source) ?? new Map<string, FontFace>();
      this.#faces.set(source, ofSource);
      const id = `${family} ${weight} ${italic}`;
      if (ofSource.has(id)) continue;
      const data = typeof source === 'string' ? `url(${JSON.stringify(source)})` : new Uint8Array(source);
      const face = new FontFaceOfPage(browserFamily(family), data, { weight: String(weight), style: italic ? 'italic' : 'normal', display: 'swap' });
      // unreadable: no error of the page's, the next family is used
      face.loaded.catch(() => {});
      ofSource.set(id, face);
      this.doc.fonts.add(face);
    }
  }

  dispose(): void {
    for (const ofSource of this.#faces.values()) for (const face of ofSource.values()) this.doc.fonts.delete(face);
    this.#faces.clear();
  }
}
