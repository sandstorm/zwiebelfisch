import { ProjectPath } from '../paths/paths';
import { type SourceOffset, SourceRange } from '../typst-document/typst-document';
import init, { Engine as WasmEngine, type InitInput, onPanic } from './wasm.gen/typst_engine';

/**
 * The Typst compiler, SVG renderer, PDF and HTML export and preview hit-testing (Rust → wasm).
 *
 * The preview runs it in a worker and hands it the project's files; it keeps the last compiled document, so clicks
 * and cursors can be mapped between source and pages. Paths are project paths like `/main.typ`, or package paths like
 * `@preview/name:0.1.0/lib.typ`. Offsets are UTF-16 code units, pages are 0-based, and coordinates are points from
 * the page's top-left.
 *
 * After a panic (a bug in Typst or the engine) or running out of memory, every later call throws the
 * `TypstEngineCrash` of the first. Only a new instance (a new worker) compiles again.
 */
export interface TypstEngine {
  /** Adds all faces of an OpenType/TrueType font (or collection). Throws if `data` is no font. */
  addFont(data: Uint8Array): void;
  /**
   * Adds the faces of a font file whose data is loaded only when a compile first uses one of them (Typst's font
   * book needs every face's `FontInfo` up front, the data only for faces it lays out). Throws if `faces` is empty.
   * If the file cannot be loaded, the compile or export that needed it reports a warning, once per file.
   */
  addLazyFont(font: LazyFont): void;
  setSource(path: string, text: string): void;
  /**
   * Adds or replaces a binary file. A project font file (`.ttf`, `.otf`, `.ttc`, `.otc`, in any folder) is also a font
   * of the compile, as on typst.app, until it is removed; only the changed file's faces are read again.
   */
  setBinary(path: string, data: Uint8Array): void;
  remove(path: string): void;
  compile(main: string): CompileResult;
  /**
   * `compile` for who keeps the pages: those whose hash is in `known` come without their SVG, which is neither drawn nor
   * copied then (most of a long document's compile after a small edit).
   */
  compileUpdate(main: string, known: ReadonlySet<string>): CompileUpdate;
  /**
   * Compiles `main` and exports it as a PDF file (null if the document has
   * errors). Does not replace the document of the last `compile`, which
   * hit-testing uses, so `main` may be another entry than the preview's.
   */
  exportPdf(main: string): PdfResult;
  /**
   * Compiles `main` to HTML (Typst's bundle export: the files its `document(..)` and `asset(..)` calls make; a
   * document without `document(..)` is one `index.html`). Each element made from source is marked with
   * `HTML_ELEMENT_ATTRIBUTE`. Does not replace the document of the last `compile`; `elementsAtCursor` reads this one.
   */
  compileHtml(main: string): HtmlResult;
  /**
   * The elements of the last `compileHtml` that the cursor at `offset` produced: the first of each HTML document that
   * has one, in bundle order. Where its text also shows elsewhere (a heading's text in a table of contents), only the
   * places in an element of what encloses the cursor (the heading itself) count. Empty if it produced none (a `#let`,
   * a comment).
   */
  elementsAtCursor(path: string, offset: SourceOffset): ElementLocation[];
  /** What is at a point of the last compiled document, or null for empty space. */
  jumpFromClick(page: PageIndex, x: Pt, y: Pt): SourceJump | null;
  /**
   * Where the cursor at `offset` is shown in the last compiled document, where it is shown first: where its text is
   * drawn (one position per page), from the start of the element around it on (not a heading's entry in an outline
   * before); where that element starts if no text is drawn there (a label: the element it labels). Empty if none.
   */
  jumpFromCursor(path: string, offset: SourceOffset): Position[];
  /**
   * Where the given source ranges of `path` are drawn in the last compiled
   * document: one box per run of glyphs (per line and page) whose character
   * lies in a range, and one per shape (rule, fraction line, rectangle) or
   * image whose syntax node starts in one. Empty ranges and code that draws
   * nothing yield nothing.
   */
  boxesForRanges(path: string, ranges: readonly SourceRange[]): PageRect[];
  /**
   * How the text of each of the source ranges of `path` (ascending, not overlapping) is set in the last compiled
   * document: as most of its text is; null where none is drawn. Raw text and math do not count, strong and emphasized
   * text only where there is no other, copies in an outline or a page's header or footer never. Empty without a document.
   */
  textStyles(path: string, ranges: readonly SourceRange[]): (TextStyle | null)[];
  /** What the text of each of the ranges (as for `textStyles`) stands on and between; null where none is drawn. */
  textGrounds(path: string, ranges: readonly SourceRange[]): (TextGround | null)[];
  /**
   * The numbers of the headings written in `path`, as Typst numbers them (whichever rule, template or package says so),
   * in the order of the last compiled document: a file included twice has each heading twice. Headings without one are
   * left out.
   */
  headingNumbers(path: string): HeadingNumber[];
  /** The faces of the project's font files (see `setBinary`). */
  projectFonts(): ProjectFont[];
  /**
   * The bytes of memory the wasm holds now. It grows while the engine needs more (its caches, the documents) and never
   * shrinks; at `ENGINE_MEMORY_LIMIT` the engine crashes.
   */
  readonly memoryInUse: number;
}

/** The most memory a wasm instance can hold (32-bit addresses): 4 GiB. */
export const ENGINE_MEMORY_LIMIT = 2 ** 32;

/**
 * What every call of a `TypstEngine` throws once the engine crashed (and all others of this wasm instance with it).
 * `message` says why: the panic's message and where it was raised (`capacity overflow (at ecow-0.2.6/src/vec.rs:1227)`),
 * else the error of the call and the memory in use.
 */
export class TypstEngineCrash extends Error {
  override readonly name = 'TypstEngineCrash';
}

/** A page of a compiled document, counted from 0 as the engine does; people see page numbers (`index + 1`). */
export type PageIndex = number & { readonly __type: 'PageIndex' };

export const PageIndex = {
  /** `value`, counted from 0, as a page index. */
  of(value: number): PageIndex {
    return value as PageIndex;
  },
};

/** A length in Typst points (1/72 inch), as the engine measures pages, from a page's top-left corner. */
export type Pt = number & { readonly __type: 'Pt' };

export const Pt = {
  /** `value`, in points, as a length. */
  of(value: number): Pt {
    return value as Pt;
  },
};

export interface CompileResult {
  /** Empty when compilation failed. */
  pages: Page[];
  diagnostics: TypstDiagnostic[];
  /**
   * Imported packages (`@namespace/name:version`) of which the engine has no
   * files. Add their files and compile again; `withPackages` does that.
   */
  missingPackages: string[];
  timings: CompileTimings;
}

/** What `compileUpdate` made: the pages the caller has without their SVG. */
export type CompileUpdate = Omit<CompileResult, 'pages'> & { pages: PageUpdate[] };

/** A page; `svg` null: the caller has the page with this hash. */
export type PageUpdate = Omit<Page, 'svg'> & { svg: string | null };

/** How long the steps of a compile took, in ms, in their order. */
export interface CompileTimings {
  /** Typst: evaluation and layout. */
  readonly typst: number;
  /** Hashing the pages and drawing the changed ones as SVG. */
  readonly svg: number;
  /** Dropping memoized results not used any more. */
  readonly evict: number;
  /** Writing the result (the SVGs of the pages not known) as JSON and copying it out of the wasm. */
  readonly json: number;
  /** Reading that JSON. */
  readonly parse: number;
}

/**
 * What a PDF compiles: an entry file and source texts that replace (or add to) the project's `.typ` files for this
 * compile only (the project itself stays as it is). `{ main, sources: {} }` is the project as it is.
 */
export interface PdfEntry {
  readonly main: string;
  /** Replaced and added `.typ` files by path; the rest of the project stays as it is. */
  readonly sources: Readonly<Record<string, string>>;
}

export interface PdfResult {
  /** The PDF file; null when compilation failed (see `diagnostics`). */
  pdf: Uint8Array | null;
  diagnostics: TypstDiagnostic[];
  /** As in `CompileResult`: add these packages and export again. */
  missingPackages: string[];
}

/** What `compileHtml` made. */
export interface HtmlResult {
  /** The bundle's files in bundle order; empty when compilation failed. */
  files: HtmlFile[];
  diagnostics: TypstDiagnostic[];
  /** As in `CompileResult`: add these packages and compile again. */
  missingPackages: string[];
}

/** A file of an HTML bundle: an HTML document, or an asset (style sheet, image, a paged document's PDF or SVG). */
export interface HtmlFile {
  /** Its path in the bundle, without leading slash: `index.html`, `chapters/intro.html`, `style.css`. */
  path: string;
  /** Changes if and only if `data` changes. */
  hash: string;
  /** Whether it is an HTML document (one the preview can show). */
  document: boolean;
  data: Uint8Array;
}

/** An element of an HTML document, by `HTML_ELEMENT_ATTRIBUTE`; `element` null: the document only. */
export interface ElementLocation {
  /** The document's bundle path (`HtmlFile.path`). */
  path: string;
  element: string | null;
}

/**
 * The attribute `compileHtml` gives each element made from source: unique within its document, and the same after an
 * edit elsewhere in the source.
 */
export const HTML_ELEMENT_ATTRIBUTE = 'data-typst-element';

export interface Page {
  /** Changes if and only if the page's content changes. */
  hash: string;
  width: Pt;
  height: Pt;
  svg: string;
}

/** A compile error or warning, at `from..to` of its file. */
export interface TypstDiagnostic extends SourceRange {
  severity: 'error' | 'warning';
  message: string;
  hints: string[];
  /** The project file it is in; null when it has no location, or is in a package file. */
  path: ProjectPath | null;
}

export interface Position {
  page: PageIndex;
  x: Pt;
  y: Pt;
}

/** A rectangle on a page, from its top-left corner. */
export interface PageRect {
  page: PageIndex;
  x: Pt;
  y: Pt;
  w: Pt;
  h: Pt;
}

export type SourceJump =
  /** `from..to` is the syntax leaf containing `offset`, e.g. a text run. */
  | {
      kind: 'source';
      path: string;
      offset: SourceOffset;
      from: SourceOffset;
      to: SourceOffset;
      /** Where the clicked source node is drawn: one box per line/page; empty for non-text. */
      boxes: PageRect[];
    }
  | { kind: 'url'; url: string }
  | ({ kind: 'position' } & Position);

/**
 * One face of a font file as Typst's font book sees it: Typst's `FontInfo` (family, variant, flags, coverage), passed
 * through as the engine wrote it, plus the face's index in its file (a collection has several).
 */
export interface FontInfo {
  readonly index: number;
  readonly family: string;
  readonly variant: { readonly style: 'normal' | 'italic' | 'oblique'; readonly weight: number };
}

/** The number of the heading at a source range (its `=` included), as plain text such as `1.2`: `TypstEngine.headingNumbers`. */
export interface HeadingNumber {
  readonly from: SourceOffset;
  readonly to: SourceOffset;
  readonly number: string;
}

/** How text is set, and where its lines are: `TypstEngine.textStyles`. */
export interface TextStyle {
  readonly family: string;
  readonly size: Pt;
  /** 100 to 900. */
  readonly weight: number;
  readonly italic: boolean;
  /** `#rrggbb` or `#rrggbbaa`; null for a gradient or tiling. */
  readonly fill: string | null;
  /** Whether all of the text is strong or emphasized: `weight` and `italic` say how that looks. */
  readonly emphasized: boolean;
  /** The baselines of the first and the last line. */
  readonly first: Baseline;
  readonly last: Baseline;
  /** From one line's baseline to the next; null for a single line. */
  readonly pitch: Pt | null;
}

/** Where a line of text stands. */
export interface Baseline {
  readonly page: PageIndex;
  readonly y: Pt;
}

/** What a text stands on and between, on the first page it is drawn on: `TypstEngine.textGrounds`. */
export interface TextGround {
  readonly page: PageIndex;
  /** Around the text itself. */
  readonly text: Bounds;
  /** The smallest filled or framed area around all of it (a callout, a table cell with a fill); not the page's own. */
  readonly area: Area | null;
  /** The lines nearest to it, whatever they belong to. */
  readonly lines: Sides<Line>;
  /** The columns of the table it is in. */
  readonly columns: TableColumns | null;
}

/** Where the columns of a table are, on the page it starts on: exact, also where it draws no lines. */
export interface TableColumns {
  /** The left edge of each; null for one that no cell starts in. */
  readonly left: readonly (Pt | null)[];
  /** The table's right edge; null where it cannot be told (a tiny table). */
  readonly right: Pt | null;
}

export interface Bounds {
  readonly left: Pt;
  readonly top: Pt;
  readonly right: Pt;
  readonly bottom: Pt;
}

export interface Area {
  readonly bounds: Bounds;
  /** `#rrggbb` or `#rrggbbaa`; null for a frame only, a gradient or a tiling. */
  readonly fill: string | null;
  readonly frame: Sides<Line>;
  readonly rounded: boolean;
}

/** Something at each side; null: nothing there. */
export interface Sides<T> {
  readonly top: T | null;
  readonly right: T | null;
  readonly bottom: T | null;
  readonly left: T | null;
}

/** A horizontal or vertical line at `at` (its y or x). */
export interface Line {
  readonly at: Pt;
  readonly width: Pt;
  readonly color: string;
}

/** A face of a font file of the project. */
export interface ProjectFont {
  readonly path: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
}

/** A font file the engine knows the faces of, with its data loaded on first use. */
export interface LazyFont {
  /** The file's name (e.g. `NewCMMath-Book.otf`), for the warning when it cannot be loaded. */
  readonly name: string;
  /** The file's faces, as the font index lists them (`mise run build:fonts`). */
  readonly faces: readonly FontInfo[];
  /**
   * The file's data, or null if it cannot be loaded (its faces then count as absent, Typst falls back to other
   * fonts, and that compile reports a warning). Called at most once, synchronously in the middle of a compile.
   */
  load(): Uint8Array | null;
}

/**
 * A new engine on this realm's wasm instance, which the first call instantiates from `wasm` (URL, bytes or response);
 * later calls ignore their `wasm`. The engines of a realm share that instance, so a crash of one crashes all. The engine
 * embeds no fonts: add them with `addLazyFont` (the preview's default fonts: `DEFAULT_FONTS` in
 * hosts/preview/worker/engine-assets) or `addFont`.
 */
export async function createEngine(wasm: InitInput | Promise<InitInput>): Promise<TypstEngine> {
  const { call, memory } = await realmInstance(wasm);
  const engine = call(() => new WasmEngine());
  /** Lazy font files that failed to load since the last report: the next compile or export reports them. */
  let unloadedFonts: string[] = [];
  const report = <R extends { diagnostics: TypstDiagnostic[] }>(json: string): R => {
    const result = parseReport<R>(json);
    result.diagnostics.push(...unloadedFonts.map(fontWarning));
    unloadedFonts = [];
    return result;
  };
  const compileUpdate = (main: string, known: ReadonlySet<string>): CompileUpdate => {
    const started = performance.now();
    const json = call(() => engine.compile(main, [...known]));
    const answered = performance.now();
    const result = report<CompileReport>(json);
    const { typst, svg, evict } = result.timings;
    const timings = { typst, svg, evict, json: Math.max(0, answered - started - typst - svg - evict), parse: performance.now() - answered };
    return { ...result, timings };
  };
  return {
    addFont: (data) => {
      if (call(() => engine.addFont(data)) === 0) throw new Error('no font found in the given data');
    },
    addLazyFont: (font) => {
      const load = () => {
        const data = font.load();
        if (data === null) unloadedFonts.push(font.name);
        return data;
      };
      if (call(() => engine.addLazyFont(JSON.stringify(font.faces), { load })) === 0) throw new Error('a lazy font needs faces');
    },
    setSource: (path, text) => assertValidPath(call(() => engine.setSource(path, text)), path),
    setBinary: (path, data) => assertValidPath(call(() => engine.setBinary(path, data)), path),
    remove: (path) => call(() => engine.remove(path)),
    // none known: every page has its SVG
    compile: (main) => compileUpdate(main, new Set()) as CompileResult,
    compileUpdate,
    exportPdf: (main) => {
      const { pdf, json } = call(() => consume(engine.exportPdf(main), (exported) => ({ pdf: exported.pdf() ?? null, json: exported.report() })));
      return { pdf, ...report<Omit<PdfResult, 'pdf'>>(json) };
    },
    compileHtml: (main) => call(() => consume(engine.compileHtml(main), (exported) => withData(report<HtmlReport>(exported.report()), exported))),
    elementsAtCursor: (path, offset) => JSON.parse(call(() => engine.elementsAtCursor(path, offset))),
    jumpFromClick: (page, x, y) => {
      const json = call(() => engine.jumpFromClick(page, x, y));
      return json === undefined ? null : JSON.parse(json);
    },
    jumpFromCursor: (path, offset) => JSON.parse(call(() => engine.jumpFromCursor(path, offset))),
    boxesForRanges: (path, ranges) => JSON.parse(call(() => engine.boxesForRanges(path, flat(ranges)))),
    textStyles: (path, ranges) => JSON.parse(call(() => engine.textStyles(path, flat(ranges)))),
    textGrounds: (path, ranges) => JSON.parse(call(() => engine.textGrounds(path, flat(ranges)))),
    headingNumbers: (path) => JSON.parse(call(() => engine.headingNumbers(path))),
    projectFonts: () => JSON.parse(call(() => engine.projectFonts())),
    get memoryInUse() {
      return memory.buffer.byteLength;
    },
  };
}

/** `ranges` as the wasm takes them: `[from, to, from, to, ...]`. */
function flat(ranges: readonly SourceRange[]): Uint32Array {
  return new Uint32Array(ranges.flatMap(({ from, to }) => [from, to]));
}

/**
 * The wasm instance of a realm (a worker, a test file): wasm-bindgen instantiates the module once per realm, and every
 * engine of the realm runs on it. Its first failing call crashes it for all of them.
 */
interface WasmInstance {
  readonly memory: WebAssembly.Memory;
  /** Calls the wasm; once a call failed, it and every later one throw the same `TypstEngineCrash`. */
  call<R>(task: () => R): R;
}

/** This realm's wasm instance, once a `createEngine` started it; undefined again if instantiating failed. */
let realm: Promise<WasmInstance> | undefined;

/** This realm's wasm instance; the first call instantiates it from `wasm`, later calls ignore their `wasm`. */
function realmInstance(wasm: InitInput | Promise<InitInput>): Promise<WasmInstance> {
  realm ??= instantiate(wasm).catch((error: unknown) => {
    realm = undefined;
    throw error;
  });
  return realm;
}

async function instantiate(wasm: InitInput | Promise<InitInput>): Promise<WasmInstance> {
  const { memory } = await init({ module_or_path: wasm });
  let panic: string | null = null;
  let crash: TypstEngineCrash | null = null;
  const call = <R>(task: () => R): R => {
    if (crash) throw crash;
    try {
      return task();
    } catch (error) {
      crash = new TypstEngineCrash(panic ?? `${String(error)} (${megabytes(memory.buffer.byteLength)} MB of memory in use)`);
      console.error(`The Typst compiler crashed: ${crash.message}`);
      throw crash;
    }
  };
  call(() => onPanic({ panicked: (message: string) => (panic = message) }));
  return { memory, call };
}

/** What `read` reads of a result the wasm made, which is freed then. */
function consume<T extends { free(): void }, R>(made: T, read: (made: T) => R): R {
  try {
    return read(made);
  } finally {
    made.free();
  }
}

/** The report of a compile: with the times the wasm can take itself. */
type CompileReport = Omit<CompileUpdate, 'timings'> & { timings: Pick<CompileTimings, 'typst' | 'svg' | 'evict'> };

/** The report of an HTML compile: its files without their data. */
type HtmlReport = Omit<HtmlResult, 'files'> & { files: Omit<HtmlFile, 'data'>[] };

/** The report's files with their data. */
function withData(result: HtmlReport, exported: { data(index: number): Uint8Array | undefined }): HtmlResult {
  return { ...result, files: result.files.map((file, index) => ({ ...file, data: exported.data(index) ?? new Uint8Array() })) };
}

function megabytes(bytes: number): string {
  return (bytes / 1e6).toFixed(0);
}

/** A report of the wasm (JSON) with its diagnostics' paths parsed: a package file has no project path. */
function parseReport<R extends { diagnostics: TypstDiagnostic[] }>(json: string): R {
  const report = JSON.parse(json) as R;
  for (const d of report.diagnostics) d.path = d.path === null ? null : ProjectPath.parse(d.path);
  return report;
}

/** A font file's data was not there when the layout needed it; it is not asked for again. */
function fontWarning(name: string): TypstDiagnostic {
  return {
    severity: 'warning',
    message: `Font file ${name} could not be loaded; Typst used another font.`,
    hints: [],
    path: null,
    ...SourceRange.of({ from: 0, to: 0 }),
  };
}

function assertValidPath(ok: boolean, path: string): void {
  if (!ok) throw new Error(`invalid project path: ${path}`);
}
