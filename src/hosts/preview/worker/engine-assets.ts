import type { FileContent } from '../../../core/project/project';
import type { FontInfo, ProjectFont } from '../../../core/typst-engine/typst-engine';
import type { DocumentFont } from '../preview';
import fontIndex from '../../../core/typst-engine/fonts.gen/index.json';
import wasmUrl from '../../../core/typst-engine/wasm.gen/typst_engine_bg.wasm?url&no-inline';

/**
 * URL of the engine's wasm binary, for `createEngine` (the preview hands it to its worker).
 *
 * Import it on the main thread only: a worker bundle that imports this module emits a second copy of the wasm and
 * of every font.
 */
export const ENGINE_WASM_URL: string = wasmUrl;

/** A font file by URL, with its name and faces: what the engine needs to load it lazily (`addLazyFont`). */
export interface FontFile {
  /** The file's name as the font index lists it, e.g. `NewCMMath-Book.otf`. */
  readonly name: string;
  readonly url: string;
  readonly faces: readonly FontInfo[];
}

const fontUrls = import.meta.glob<string>('../../../core/typst-engine/fonts.gen/*.{otf,ttf}', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});

/**
 * Typst's default fonts (Libertinus Serif, New Computer Modern + Math, DejaVu Sans Mono) as separate static assets,
 * with their faces from the index. `mise run build:fonts` copies them from the pinned typst-assets crate and writes
 * the index; the bundler emits one file each and inlines the index (16 KB).
 */
export const DEFAULT_FONTS: readonly FontFile[] = Object.entries(fontIndex as Record<string, FontInfo[]>).map(
  ([name, faces]) => ({ name, url: fontUrls[`../../../core/typst-engine/fonts.gen/${name}`], faces }),
);

/** The faces of `families`: those of `projectFonts` (their data from the project's `files`), and Typst's default ones. */
export function documentFonts(families: ReadonlySet<string>, projectFonts: readonly ProjectFont[], files: Readonly<Record<string, FileContent>>): DocumentFont[] {
  const own = projectFonts.flatMap(({ path, family, weight, italic }) => {
    const source = files[path];
    return source instanceof Uint8Array ? [{ family, weight, italic, source }] : [];
  });
  const defaults = DEFAULT_FONTS.flatMap(({ url, faces }) =>
    faces.map(({ family, variant }) => ({ family, weight: variant.weight, italic: variant.style !== 'normal', source: url })),
  );
  return [...own, ...defaults].filter(({ family }) => families.has(family));
}
