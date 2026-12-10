// Completing file paths in Typst strings for CodeMirror (the Source editors and the Visual editor's raw boxes).
// See typstLanguage in ../typst-language.ts.
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState, type Extension } from '@codemirror/state';
import { ProjectPath } from '../../../core/paths/paths';
import { filePathAt, type PathCall } from '../../../core/typst-syntax/typst-syntax';

/**
 * Completes the path string under the cursor (`#include "ch|"`, `image("|")`) with the project's files that the
 * call reads, as `file` writes them (relative to its folder, else from the root `/…`):
 * - `include`, `import`: Typst files other than `file`
 * - `image`, `bibliography`, `json`, `csv`, …: files of the endings the function reads
 * - `read`: any file
 *
 * Opens while typing in such a string, also one not closed yet, and on Ctrl+Space.
 */
export function pathCompletion(paths: () => readonly ProjectPath[], file: () => ProjectPath | null): Extension {
  const complete = (context: CompletionContext): CompletionResult | null => {
    const at = filePathAt(context.state.doc.toString(), context.pos) ?? openPathAt(context);
    const current = file();
    if (!at || !current) return null;
    const options = paths()
      .filter((path) => path !== current && reads(at.call, path))
      .map((path) => ({ label: ProjectPath.referenceTo(current, path), type: 'file' }));
    return { from: at.from, to: at.to, options, validFor: /^[^"\\]*$/ };
  };
  return [autocompletion(), EditorState.languageData.of(() => [{ autocomplete: complete }])];
}

/** A path string still open at the cursor, which Typst's syntax does not read as one yet: `#include "chap|`. */
function openPathAt(context: CompletionContext): { call: PathCall; from: number; to: number } | null {
  const before = context.matchBefore(OPEN_PATH);
  const match = before && OPEN_PATH.exec(before.text);
  if (!match || match[3].startsWith('@')) return null;
  return { call: (match[1] ?? match[2]) as PathCall, from: context.pos - match[3].length, to: context.pos };
}

const OPEN_PATH = /\b(?:(include|import)\s+|(image|read|json|csv|yaml|toml|xml|cbor|bibliography)\(\s*)"([^"\\\n]*)$/;

/** Whether `call` reads files like `path`. */
function reads(call: PathCall, path: ProjectPath): boolean {
  const endings = ENDINGS[call];
  return !endings || endings.includes(ProjectPath.extension(path).toLowerCase());
}

/** The endings of the files each call reads; none: any file. */
const ENDINGS: Partial<Record<PathCall, readonly string[]>> = {
  include: ['.typ'],
  import: ['.typ'],
  image: ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.pdf'],
  bibliography: ['.bib', '.yml', '.yaml'],
  json: ['.json'],
  csv: ['.csv'],
  yaml: ['.yml', '.yaml'],
  toml: ['.toml'],
  xml: ['.xml'],
  cbor: ['.cbor'],
};
