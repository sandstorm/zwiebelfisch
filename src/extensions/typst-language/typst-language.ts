import { ProjectPath } from '../../core/paths/paths';
import { quote } from '../../core/typst-syntax/typst-syntax';
import type { DocumentDropEditProvider } from '../../hosts/languages/languages';
import type { Extension } from '../../hosts/extension-host/extension-host';
import { HELP } from '../help/help-api';
import { pathCompletion } from './source-editor/path-completion';
import { typstSyntax } from './source-editor/typst-syntax';
import { TYPST_HELP } from './window/typst-help';

/**
 * Typst as a language, used by:
 * - every CodeMirror of Typst (Source editors, the code of the Visual editor's raw boxes, a `.typ` in the text files'
 *   editor): highlighting, indentation and completing the paths of `#include "…"`, `image("…")`, … with the project's
 *   files
 * - the help sheet "Typst basics"
 * - a Typst file dropped from the file panel into another: `#include "chapter.typ"`
 *
 * The syntax reports no errors, so each error is shown once, from the compiler.
 */
export function typstLanguage(): Extension {
  return {
    id: 'typst-language',
    activate({ extensions, sourceEditor, languages, project, subscriptions }) {
      subscriptions.push(
        sourceEditor.registerCodeMirrorExtension({ language: 'typst' }, typstSyntax()),
        sourceEditor.registerCodeMirrorExtension({ language: 'typst' }, (editor) => pathCompletion(() => project.paths(), () => editor.path())),
        languages.registerDocumentDropEditProvider({ language: 'typst' }, includeDrops),
      );
      const help = extensions.getExtension(HELP);
      if (help) subscriptions.push(help.exports.registerSheet({ language: 'typst' }, TYPST_HELP));
    },
  };
}

/** A Typst file dropped into another: `#include "path"` (never into itself: Typst would include it forever). */
const includeDrops: DocumentDropEditProvider = {
  provideDocumentDropEdits: ({ path }, _position, file) =>
    ProjectPath.isTypst(file) && file !== path ? { insertText: `#include ${quote(ProjectPath.referenceTo(path, file))}` } : null,
};
