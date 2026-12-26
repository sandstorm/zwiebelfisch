import { ProjectPath } from '../../core/paths/paths';
import type { FileContent } from '../../core/project/project';
import type { LanguageContribution } from '../../hosts/languages/languages';
import type { EditorProvider } from '../../hosts/window/window';
import { FilePermission } from '../../hosts/extension-host/workspace/workspace';
import type { ExtensionContext, Extension } from '../../hosts/extension-host/extension-host';
import { HELP } from '../help/help-api';
import { SEARCH_EVERYWHERE } from '../search-everywhere/search-everywhere-api';
import css from './text-files.css?inline';
import { BIBTEX_HELP } from './window/bibtex-help';
import { TextFileEditor } from './window/text-file-editor';
import { textSearch } from './window/text-search';

/**
 * The text files a Typst project reads, editable: data (CSV, JSON, YAML, TOML, XML), bibliographies, plain text,
 * Markdown and Mermaid.
 *
 * - The editor `textFiles.editor` shows them in plain CodeMirror and saves the whole file a moment after the
 *   last edit. Where others edit it too, the last save wins: text files are not merged as they are typed. A
 *   Readonly file (`workspace.fs`) opens read-only.
 * - Their languages are declared (`.bib` is `bibtex`, `.mmd` is `mermaid`, …), with the help sheet "BibTeX".
 * - Search everywhere gets the group "Text": lines in these files and in the Typst files.
 */
export function textFiles(): Extension {
  return {
    id: 'text-files',
    contributes: { languages: TEXT_LANGUAGES },
    activate(context) {
      const { project, extensions, window, subscriptions } = context;
      subscriptions.push(
        window.registerStyleSheet(css),
        window.registerEditorProvider('textFiles.editor', textFileEditor(context), { filenamePattern: TEXT_FILES, displayName: 'Text', icon: TEXT_ICON }),
      );
      const everywhere = extensions.getExtension(SEARCH_EVERYWHERE);
      if (everywhere) subscriptions.push(everywhere.exports.registerProvider(textSearch({ project, window, isTextFile: (path) => isTextFile(path) })));
      const help = extensions.getExtension(HELP);
      if (help) subscriptions.push(help.exports.registerSheet({ language: 'bibtex' }, BIBTEX_HELP));
    },
  };
}

/**
 * A TextFileEditor per opened file, saving into the project, following the file's changes from elsewhere and
 * selecting what is to be revealed (`window.showDocument(path, { selection })`).
 */
function textFileEditor({ project, window, workspace, languages, sourceEditor }: ExtensionContext): EditorProvider {
  return {
    resolveEditor({ path, content }, panel) {
      const editor = new TextFileEditor(panel.element, {
        path,
        text: text(content),
        readOnly: workspace.fs.stat(path).permissions === FilePermission.Readonly,
        extensions: sourceEditor.codeMirrorExtensionsFor({ editor: 'other', languageId: languages.getLanguageId(path) ?? 'plaintext', path: () => path }),
        save: (saved) =>
          void workspace.applyEdit({ kind: 'update', path, content: saved }).then((problem) => problem && window.showErrorMessage(`${ProjectPath.displayName(path)} not saved: ${problem}`)),
      });
      const changes = project.onDidChangeFile((change) => {
        if (change.kind === 'update' && change.path === path) editor.reload(text(change.content));
      });
      panel.onDidRequestReveal((range) => editor.reveal(range.from, range.to));
      panel.onDidDispose(() => {
        changes.dispose();
        editor.dispose();
      });
    },
  };
}

/** A file's content as text: bytes (uploaded, or from a collaboration room) are UTF-8. */
function text(content: FileContent): string {
  return typeof content === 'string' ? content : new TextDecoder().decode(content);
}

/** Whether `path` is a file it opens (by ending). */
function isTextFile(path: ProjectPath): boolean {
  const ending = ProjectPath.extension(path).toLowerCase();
  return TEXT_LANGUAGES.some((language) => language.extensions.includes(ending));
}

/**
 * The files it opens, by language (VS Code's language ids) and ending, declared for `languages.getLanguageId`: those
 * Typst reads as text (`csv`, `json`, `yaml`, `toml`, `xml`, `read`, `bibliography`; `.mmd` Mermaid).
 */
const TEXT_LANGUAGES: readonly LanguageContribution[] = [
  { id: 'csv', extensions: ['.csv'] },
  { id: 'json', extensions: ['.json'] },
  { id: 'yaml', extensions: ['.yaml', '.yml'] },
  { id: 'toml', extensions: ['.toml'] },
  { id: 'xml', extensions: ['.xml'] },
  { id: 'bibtex', extensions: ['.bib'] },
  { id: 'plaintext', extensions: ['.txt'] },
  { id: 'markdown', extensions: ['.md'] },
  { id: 'mermaid', extensions: ['.mmd'] },
];
const TEXT_FILES = `*.{${TEXT_LANGUAGES.flatMap((language) => language.extensions.map((ending) => ending.slice(1))).join(',')}}`;
/** The icon of text files (where side panels list files). */
const TEXT_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 1.5h5.5L13 5v9.5H4z"/><path d="M9.5 1.5V5H13M6 8h5M6 10.5h5M6 13h3"/></svg>';
