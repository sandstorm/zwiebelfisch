import type { SyntaxNode, Tree } from '@lezer/common';
import { typstParser, typstSyntaxKinds, type TypstSyntaxKind } from 'codemirror-lang-typst/lezer';
import { perf } from '../perf/perf';
import { PathReference, ProjectPath } from '../paths/paths';
import { SourceOffset, SourceRange, TypstDocument, type TextChange } from '../typst-document/typst-document';

/**
 * The file paths `source` names, in order: the string of `#import "…"` / `#include "…"` and the first positional
 * argument of `image`, `read`, `json`, `csv`, `yaml`, `toml`, `xml`, `cbor` and `bibliography` (each string of a
 * bibliography array). Package imports, empty strings, computed paths and methods (`image.decode`) are left out.
 * `from` / `to` look at a part only.
 *
 * This file is the Typst syntax that several extensions and the Typst ↔ ProseMirror specs need, read from the Lezer
 * tree of codemirror-lang-typst (`syntaxTree`): the files a text names, the order Typst reads the project's files in
 * (`neighbours`), the change that imports a name (`calculateImportChange`; returned, not applied), the names imports
 * bind (`importedNames`) and helpers to read calls and strings (`calleeName`, `namedArgument`, …).
 */
export function findFilePaths(source: TypstSource, options: { from?: number; to?: number } = {}): PathInSource[] {
  const text = sourceText(source);
  const found: PathInSource[] = [];
  syntaxTree(source).iterate({
    from: options.from,
    to: options.to,
    enter: (node) => {
      for (const path of pathsOf(node.node, text)) if (path.path !== '' && !isPackage(path.path)) found.push(path);
    },
  });
  return found;
}

/** The file path string `offset` is in or at the end of (as `findFilePaths` finds them, an empty `""` too), or null; never a package. */
export function filePathAt(source: TypstSource, offset: number): PathInSource | null {
  const text = sourceText(source);
  let found: PathInSource | null = null;
  syntaxTree(source).iterate({
    from: offset,
    to: offset,
    enter: (node) => {
      found ??= pathsOf(node.node, text).find((path) => path.from <= offset && offset <= path.to && !isPackage(path.path)) ?? null;
    },
  });
  return found;
}

/** Typst source: a text, a TypstDocument, or a holder of a text that never changes it (a link provider's TextDocument). */
export type TypstSource = string | { readonly text: string };

/**
 * The Lezer syntax tree of `source`:
 * - a text: parsed on every call
 * - a TypstDocument: its own tree of its current text
 * - another holder of a text: parsed once per holder (the link providers of an editor share one)
 */
export function syntaxTree(source: TypstSource): Tree {
  if (typeof source === 'string') return parse(source);
  if (source instanceof TypstDocument) return source.syntaxTree;
  let tree = TREES.get(source);
  if (!tree) TREES.set(source, (tree = parse(source.text)));
  return tree;
}

function parse(text: string): Tree {
  return perf.span('text.parse', () => typstParser.parse(text));
}

/** The text of `source`. */
export function sourceText(source: TypstSource): string {
  return typeof source === 'string' ? source : source.text;
}

/** The trees of the text holders that are no TypstDocument. */
const TREES = new WeakMap<{ readonly text: string }, Tree>();

/** What names the path: `#import`, `#include`, or the function whose first argument it is. */
export type PathCall = 'import' | 'include' | 'image' | 'read' | 'json' | 'csv' | 'yaml' | 'toml' | 'xml' | 'cbor' | 'bibliography';

/** A file path written in Typst source, as written (relative to that file, or `/` from the project root); `from..to` is its text (inside the quotes). */
export interface PathInSource extends SourceRange {
  /** The path as Typst reads it (escapes decoded). */
  path: PathReference;
  call: PathCall;
}

/** The Typst file `path`; undefined when there is none (missing, or not a Typst file). */
export type ReadDocument = (path: ProjectPath) => TypstDocument | undefined;

/**
 * The files read before and after `path` (null at the end), or null when `path` is the main file or not included
 * at all. Typst reads the main file, then every file it `#include`s, depth first (a nested include comes right
 * after the text before it); imports, missing files, a file included a second time and include cycles add nothing.
 */
export function neighbours(read: ReadDocument, main: ProjectPath, path: ProjectPath): { previous: ProjectPath; next: ProjectPath | null } | null {
  const order = readingOrder(read, main);
  const index = order.indexOf(path);
  if (index <= 0) return null;
  return { previous: order[index - 1], next: order[index + 1] ?? null };
}

/** What to import, and how to recognise and write the module's import. */
export interface ImportRequest {
  /** The name to import, e.g. `margin-note`, `note`. */
  name: string;
  /** Whether an import's module string (its value, e.g. `@preview/drafting:0.2.2`, `styles.typ`) is the module. */
  matches(module: string): boolean;
  /** The text of a new import, added at the top when no import of the module can take the name (with its newline). */
  create(): string;
  /** Where the name is used: only imports ending before it count (an import binds names only after itself). Default: the end. */
  use?: SourceOffset;
}

/**
 * Decides the change that makes `name` imported from the module in Typst
 * `text`, without applying it: the caller sends it through
 * `TypstDocument.change`, possibly merged with its own changes into one edit
 * (one undo step).
 *
 * Null when an import before `use` already brings it (by name or `*`); else
 * the name is added to the item list of the first such import of the module
 * (`: a, b` → `: a, b, name`; a bare `#import "m"` gets `: name`), or
 * `create()` goes at the top, also when an import after `use` brings the
 * name already (the caller decides about that one: two imports of a name are
 * valid Typst).
 */
export function calculateImportChange(text: string, request: ImportRequest): TextChange | null {
  const use = request.use ?? text.length;
  for (let node = syntaxTree(text).topNode.firstChild; node && node.to <= use; node = node.nextSibling) {
    if (node.name !== TypstNode.ModuleImport || !importsModule(text, node, request)) continue;
    const change = extend(text, node, request.name);
    if (change !== undefined) return change;
  }
  return insert(0, request.create());
}

/** A name an import binds: `sheets` of `#import "m": sheets`; `sheets as t` binds `t`; `*` binds every name of the module. */
export interface ImportedName {
  /** The module string's value (`data/runs.ic.gen.typ`, `@preview/merman:0.4.0`). */
  readonly module: string;
  /** The module's name imported, or `*`. */
  readonly name: string;
  /** The name it is bound to in the file (`t` of `sheets as t`), or `*`. */
  readonly binding: string;
}

/** The names the item lists of the imports in Typst `text` that end before `use` (default: the end) bind, in order. */
export function importedNames(text: string, use: SourceOffset = SourceOffset.of(text.length)): ImportedName[] {
  const names: ImportedName[] = [];
  for (let node = syntaxTree(text).topNode.firstChild; node && node.to <= use; node = node.nextSibling) {
    const str = node.name === TypstNode.ModuleImport ? node.getChild(TypstNode.Str) : null;
    if (str) names.push(...namesOf(text, node, text.slice(str.from + 1, str.to - 1)));
  }
  return names;
}

// Reading Typst syntax (Lezer nodes of codemirror-lang-typst's grammar) as the Visual editor's parse functions and
// toTypst functions need it. A call is the grammar's `FuncCall`: its callee (`Ident`, or `FieldAccess` for
// `table.header`) and its `Args`, which hold `(`, the arguments (`Named` for `key: value`), separators, `)` and the
// trailing content blocks `[..]`.

/**
 * The names of the grammar's nodes (`node.name === TypstNode.FuncCall`). They come from the parser, so a name it does not
 * have, or no longer after an update, is a type error; as a mere string it would never match, and the construct would
 * become a raw box without a word.
 */
export const TypstNode = Object.fromEntries(typstSyntaxKinds.map((name) => [name, name])) as { readonly [Name in TypstNodeName]: Name };

export type TypstNodeName = TypstSyntaxKind;

/** The children of `node`, in order. */
export function children(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
}

/** The name of the function `call` (a `FuncCall`) calls: `table` of `table(..)`; '' if it is no plain name (`table.header(..)`). */
export function calleeName(call: SyntaxNode, source: string): string {
  const callee = call.firstChild;
  return callee?.name === TypstNode.Ident ? source.slice(callee.from, callee.to) : '';
}

/**
 * The arguments in the parentheses of `call` (a `FuncCall`), in order: expressions and `Named` nodes (`key: value`),
 * comments too; separators and spaces left out. Empty without (closed) parentheses.
 */
export function callArguments(call: SyntaxNode): SyntaxNode[] {
  const args = call.getChild(TypstNode.Args);
  if (args?.firstChild?.name !== TypstNode.LeftParen || !args.getChild(TypstNode.RightParen)) return [];
  const result: SyntaxNode[] = [];
  for (let arg = args.firstChild.nextSibling; arg && arg.name !== TypstNode.RightParen; arg = arg.nextSibling) {
    if (arg.name !== TypstNode.Comma && arg.name !== TypstNode.Space) result.push(arg);
  }
  return result;
}

/** The value of the named argument `name` of `call` (`[..]` of `caption: [..]`), or null if it has none. */
export function namedArgument(call: SyntaxNode, name: string, source: string): SyntaxNode | null {
  const named = callArguments(call).find((arg) => arg.name === TypstNode.Named && arg.firstChild && source.slice(arg.firstChild.from, arg.firstChild.to) === name);
  return named?.lastChild ?? null;
}

/**
 * The content blocks after the parentheses of `call`, or all of its arguments without parentheses: `[a]`, `[b]` of
 * `#f(..)[a][b]`, none of `#f(..)`. Null if they, or the parentheses, are not closed.
 */
export function trailingContent(call: SyntaxNode): SyntaxNode[] | null {
  const args = call.getChild(TypstNode.Args);
  const close = args?.firstChild?.name === TypstNode.LeftParen ? args.getChild(TypstNode.RightParen) : null;
  if (!args || (args.firstChild?.name === TypstNode.LeftParen && !close)) return null;
  const blocks = children(args).filter((node) => !close || node.from >= close.to);
  return blocks.every(isClosedContent) ? blocks : null;
}

/** Whether `call` is `name(..)` alone: closed parentheses, no content block after them. */
export function hasOnlyArguments(call: SyntaxNode): boolean {
  const args = call.getChild(TypstNode.Args);
  return args?.firstChild?.name === TypstNode.LeftParen && args.lastChild?.name === TypstNode.RightParen;
}

/** The source range of `node` with the `#` right before it, if it has one (`#table(..)` in markup; not `table(..)` as an argument). */
export function withHash(node: SyntaxNode): SourceRange {
  const hash = node.prevSibling;
  return SourceRange.of({ from: hash?.name === TypstNode.Hash && hash.to === node.from ? hash.from : node.from, to: node.to });
}

/** Whether `node` is a content block `[..]` with its closing bracket. */
export function isClosedContent(node: SyntaxNode): boolean {
  return node.name === TypstNode.ContentBlock && node.lastChild?.name === TypstNode.RightBracket && node.getChild(TypstNode.Markup) !== null;
}

/** A Typst string literal's value, if it uses no escapes other than `\"` and `\\`. */
export function decodeString(literal: string): string | null {
  return /^"(?:[^"\\\n]|\\["\\])*"$/.test(literal) ? literal.slice(1, -1).replace(/\\(["\\])/g, '$1') : null;
}

/** A Typst string literal with value `text`. */
export function quote(text: string): string {
  return `"${text.replace(/["\\]/g, '\\$&')}"`;
}

/**
 * Whether `code`, an expression in code (an argument), reads the same after
 * a `#` in markup: one embedded expression, nothing after it, no errors.
 * `ms(18)`, `x.y`, `"text"`, `1pt` and `$x^2$` do; `-1`, `a + b` or a
 * comment do not.
 */
export function isEmbeddable(code: string): boolean {
  if (code.trim() !== code || code === '') return false;
  const markup = `#${code}`;
  const tree = syntaxTree(markup);
  const hash = tree.topNode.firstChild;
  const expression = hash?.name === TypstNode.Hash ? hash.nextSibling : null;
  const whole = expression?.from === 1 && expression.to === markup.length && !expression.nextSibling;
  if (!whole || /Comment/.test(expression.name)) return false;
  let broken = false;
  tree.iterate({
    enter: (node) => {
      if (node.type.isError || node.name === TypstNode.Error) broken = true;
    },
  });
  return !broken;
}

/** The markup that shows what `code` (an embeddable expression) does: `#code`, or an equation as it is. */
export function markupSource(code: string): string {
  return code.startsWith('$') ? code : `#${code}`;
}

function pathsOf(node: SyntaxNode, text: string): PathInSource[] {
  if (node.name === TypstNode.ModuleImport || node.name === TypstNode.ModuleInclude) return importPaths(node, text);
  return node.name === TypstNode.FuncCall ? callPaths(node, text) : [];
}

/** `import "…"` / `include "…"`. */
function importPaths(node: SyntaxNode, text: string): PathInSource[] {
  const string = node.getChild(TypstNode.Str);
  return string ? [pathIn(string, text, node.name === TypstNode.ModuleImport ? 'import' : 'include')] : [];
}

/** `@preview/merman:0.4.0`: a package, no file. */
function isPackage(path: string): boolean {
  return path.startsWith('@');
}

function pathIn(string: SyntaxNode, text: string, call: PathCall): PathInSource {
  const from = string.from + 1;
  const to = Math.max(from, text[string.to - 1] === '"' && string.to - 1 > string.from ? string.to - 1 : string.to);
  return { path: PathReference.of(unescape(text.slice(from, to))), ...SourceRange.of({ from, to }), call };
}

function unescape(raw: string): string {
  return raw.replace(/\\(u\{([0-9a-fA-F]+)\}|.)/g, (all, escape: string, hex?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : (ESCAPES[escape] ?? all),
  );
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

/** `image("…")`, `bibliography(("…", "…"))`, …: the first positional argument. */
function callPaths(node: SyntaxNode, text: string): PathInSource[] {
  const callee = node.firstChild;
  const name = callee?.name === TypstNode.Ident ? pathCall(text.slice(callee.from, callee.to)) : null;
  const first = name ? firstPositional(node.getChild(TypstNode.Args)) : null;
  if (!name || !first) return [];
  const strings = first.name === TypstNode.Array && name === 'bibliography' ? first.getChildren(TypstNode.Str) : first.name === TypstNode.Str ? [first] : [];
  return strings.map((string) => pathIn(string, text, name));
}

function pathCall(callee: string): PathCall | null {
  return CALLS.has(callee) ? (callee as PathCall) : null;
}

/** Functions whose first positional argument is a file path. */
const CALLS: ReadonlySet<string> = new Set<PathCall>(['image', 'read', 'json', 'csv', 'yaml', 'toml', 'xml', 'cbor', 'bibliography']);

function firstPositional(args: SyntaxNode | null): SyntaxNode | null {
  for (let child = args?.firstChild ?? null; child; child = child.nextSibling) {
    if (!SYNTAX.has(child.name)) return child.name === TypstNode.Named || child.name === TypstNode.Spread ? null : child;
  }
  return null;
}

const SYNTAX: ReadonlySet<string> = new Set<TypstNodeName>(['LeftParen', 'RightParen', 'Comma', 'Space', 'LineComment', 'BlockComment']);

/** The main file, then every file it `#include`s, as `neighbours` describes; empty without a main file. */
function readingOrder(read: ReadDocument, main: ProjectPath): ProjectPath[] {
  const order: ProjectPath[] = [];
  const visit = (path: ProjectPath) => {
    const document = read(path);
    if (document === undefined || order.includes(path)) return;
    order.push(path);
    for (const reference of includes(document)) {
      const target = ProjectPath.resolve(path, reference);
      if (target !== null) visit(target);
    }
  };
  visit(main);
  return order;
}

/** The paths `document` `#include`s now: looked up once per syntax tree, so once per change of the document. */
function includes(document: TypstDocument): readonly PathReference[] {
  const tree = document.syntaxTree;
  let found = INCLUDES.get(tree);
  if (!found) INCLUDES.set(tree, (found = findFilePaths(document).flatMap((reference) => (reference.call === 'include' ? [reference.path] : []))));
  return found;
}

/** The includes of the syntax trees of documents. */
const INCLUDES = new WeakMap<Tree, readonly PathReference[]>();

function importsModule(text: string, node: SyntaxNode, request: ImportRequest): boolean {
  const str = node.getChild(TypstNode.Str);
  return str !== null && request.matches(text.slice(str.from + 1, str.to - 1));
}

/** For an import of the module: null if it brings `name` already, the edit adding it, or undefined if it cannot take it (`as`). */
function extend(text: string, node: SyntaxNode, name: string): TextChange | null | undefined {
  const items = node.getChild(TypstNode.ImportItems);
  if (node.getChild(TypstNode.Star) || (items && imports(text, items, name))) return null;
  if (items) return addItem(items, name);
  const str = node.getChild(TypstNode.Str)!;
  return str.to === node.to ? insert(str.to, `: ${name}`) : undefined;
}

function imports(text: string, items: SyntaxNode, name: string): boolean {
  return items.getChildren(TypstNode.ImportItemPath).some((item) => text.slice(item.from, item.to) === name);
}

/** Adds `name` after the last item of an import list, which may end with a comma. */
function addItem(items: SyntaxNode, name: string): TextChange {
  const last = items.lastChild!;
  return last.name === TypstNode.Comma ? insert(last.to, ` ${name}`) : insert(last.to, `, ${name}`);
}

function insert(at: number, text: string): TextChange {
  return { from: SourceOffset.of(at), to: SourceOffset.of(at), insert: text };
}

/** The names one `ModuleImport` of `module` binds. */
function namesOf(text: string, node: SyntaxNode, module: string): ImportedName[] {
  const items = node.getChild(TypstNode.ImportItems);
  const star: ImportedName[] = node.getChild(TypstNode.Star) ? [{ module, name: '*', binding: '*' }] : [];
  const named = (items ? children(items) : []).flatMap((item) => {
    const parts = itemParts(item);
    return parts ? [{ module, name: text.slice(parts.path.from, parts.path.to), binding: text.slice(parts.binding.from, parts.binding.to) }] : [];
  });
  return [...star, ...named];
}

/** The name an import item takes from the module and the one it binds (`a as b`: `a`, `b`); null for separators. */
function itemParts(item: SyntaxNode): { path: SyntaxNode; binding: SyntaxNode } | null {
  if (item.name === TypstNode.ImportItemPath) return { path: item, binding: item };
  const path = item.name === TypstNode.RenamedImportItem ? item.getChild(TypstNode.ImportItemPath) : null;
  const binding = item.getChildren(TypstNode.Ident).at(-1);
  return path && binding ? { path, binding } : null;
}

/**
 * Markup `text` to be written right after `syntax` (`#name`, `#f(x)`, `@intro`), its first character escaped if Typst
 * would read it as part of `syntax`: `@intro` + `s` as `@intros`, `#f(x)` + `.y` as a field, and a `;` as the end of the code.
 */
export function escapeAfterSyntax(syntax: string, text: string): string {
  return continuation(syntax)?.test(text) ? `\\${text}` : text;
}

/** What Typst would read as part of `syntax` right after it; null: nothing. */
function continuation(syntax: string): RegExp | null {
  if (syntax.startsWith('@')) return syntax.endsWith(']') ? null : CONTINUES_NAME;
  if (!syntax.startsWith('#')) return null;
  return /[)\]}"]$/.test(syntax) ? CONTINUES_CALL : CONTINUES_CODE;
}

/** More of a reference's name; `.` and `:` only when more name characters follow. */
const CONTINUES_NAME = /^(?:[\p{L}\p{N}_-]|[.:][\p{L}\p{N}_-])/u;
/** More of a closed expression: arguments, a field, the `;` ending the code. */
const CONTINUES_CALL = /^(?:[(;]|\.[\p{L}\p{N}_])/u;
/** The same of an identifier or a number, or more of its characters. */
const CONTINUES_CODE = /^(?:[\p{L}\p{N}_(;-]|\.[\p{L}\p{N}_])/u;
