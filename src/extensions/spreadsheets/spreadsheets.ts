import type { FileChange, Project } from '../../core/project/project';
import { Disposable } from '../../core/disposable/disposable';
import { EventEmitter } from '../../core/event-emitter/event-emitter';
import { ProjectPath } from '../../core/paths/paths';
import { findFilePaths } from '../../core/typst-syntax/typst-syntax';
import type { DocumentDropEditProvider, DocumentLinkProvider } from '../../hosts/languages/languages';
import type { ExtensionContext, Extension } from '../../hosts/extension-host/extension-host';
import { FilePermission } from '../../hosts/extension-host/workspace/workspace';
import { HELP } from '../help/help-api';
import css from './spreadsheets.css?inline';
import { calculateSheetFigure, droppedSpreadsheet, firstSheet } from './model/sheet-figure';
import { spreadsheetPath, typstPath } from './model/typst-file';
import { registerInsertSpreadsheet } from './visual-editor/insert-spreadsheet';
import { SpreadsheetEditor } from './window/spreadsheet-editor';
import { SPREADSHEET_HELP } from './window/spreadsheet-help';
import type { JoinOptions, SharedEdits, SpreadsheetsApi, SpreadsheetSharing } from './spreadsheets-api';
import type { WorkbookEdit } from './window/workbook';

/**
 * Spreadsheets (`.ic` files), edited in IronCalc's workbook UI and used in documents as Typst tables.
 *
 * - The editor `spreadsheets.editor` shows a spreadsheet. Every edit saves the file and writes
 *   `name.ic.gen.typ` next to it, the Typst file documents import, so Typst never needs a spreadsheet engine.
 * - "New spreadsheet…" (menu `files/new`) creates an empty one.
 * - "Insert spreadsheet" (Insert menu) creates one with a starter table and inserts it as a figure; so does a
 *   spreadsheet dropped from the file panel into the text.
 * - The path of a spreadsheet's Typst file in Typst text is the link "Edit spreadsheet", which opens the spreadsheet.
 * - Others edit a spreadsheet at the same time where an extension shares its edits (`SpreadsheetsApi`); their
 *   selected cells show in their colors. Without one, a spreadsheet is edited alone.
 * - `.ic` files are the language `ironcalc`, with the help sheet "Spreadsheet formulas".
 *
 * IronCalc (with React, a 2 MB engine) is loaded only when a spreadsheet is first shown or inserted.
 */
export function spreadsheets(): Extension<SpreadsheetsApi> {
  return {
    id: 'spreadsheets',
    contributes: {
      commands: [{ command: NEW_SPREADSHEET, title: 'New spreadsheet…', category: 'Spreadsheets' }],
      languages: [{ id: 'ironcalc', extensions: ['.ic'] }],
    },
    activate(context) {
      const { project, extensions, commands, window, workspace, languages, subscriptions } = context;
      const sharing = new Sharing();
      subscriptions.push(
        window.registerStyleSheet(css),
        window.registerEditorProvider(
          'spreadsheets.editor',
          {
            resolveEditor(document, panel) {
              const editor = new SpreadsheetEditor(
                panel.element,
                (path, file) => {
                  const mayWrite = workspace.fs.stat(path).permissions !== FilePermission.Readonly;
                  return { mayWrite, onEdit: (edit) => save(context, path, edit), join: (format) => sharing.join(path, { file, format, mayWrite }) };
                },
                (css) => window.registerStyleSheet(css),
              );
              const show = () => void editor.show(document.path, document.content);
              show();
              const joining = sharing.onDidGetReady(show);
              panel.onDidDispose(() => Disposable.from(joining, editor).dispose());
            },
          },
          { filenamePattern: '*.ic', displayName: 'Spreadsheet', icon: SPREADSHEET_ICON },
        ),
        commands.registerCommand(NEW_SPREADSHEET, (resource?: ProjectPath) => newSpreadsheet(context, resource)),
        window.registerMenuItem('files/new', { command: NEW_SPREADSHEET, group: 'navigation', order: 15, when: (menu) => !menu.folderIsReadonly }),
        languages.registerDocumentLinkProvider({ language: 'typst' }, spreadsheetLinks(project), { priority: 110 }),
        languages.registerDocumentDropEditProvider({ language: 'typst' }, sheetDrops(project), { priority: 110 }),
        registerInsertSpreadsheet(context, async (fileName) => (await import('./window/workbook')).newWorkbook(fileName)),
      );
      const help = extensions.getExtension(HELP);
      if (help) subscriptions.push(help.exports.registerSheet({ language: 'ironcalc' }, SPREADSHEET_HELP));
      return sharing;
    },
  };
}

/** Who shares the edits of spreadsheets: the last one registered. */
class Sharing implements SpreadsheetsApi {
  private current: SpreadsheetSharing | null = null;
  private readonly gotReady = new EventEmitter<void>();
  readonly onDidGetReady = this.gotReady.event;

  shareEdits(sharing: SpreadsheetSharing): Disposable {
    this.current = sharing;
    void sharing.ready.then(() => this.current === sharing && this.gotReady.fire());
    return new Disposable(() => {
      if (this.current === sharing) this.current = null;
    });
  }

  join(path: ProjectPath, options: JoinOptions): SharedEdits | null {
    return this.current?.join(path, options) ?? null;
  }
}

/**
 * The paths of spreadsheets' Typst files in Typst text as links "Edit spreadsheet" to the spreadsheet, when it is in the
 * project (else the path keeps its plain file link).
 */
function spreadsheetLinks(project: Pick<Project, 'has'>): DocumentLinkProvider {
  return {
    provideDocumentLinks: (document) =>
      findFilePaths(document).flatMap(({ path: reference, from, to }) => {
        const resolved = ProjectPath.resolve(document.path, reference);
        const target = resolved && spreadsheetPath(resolved);
        return target && project.has(target) ? [{ range: { from, to }, target, tooltip: 'Edit spreadsheet' }] : [];
      }),
  };
}

/** The command behind "New spreadsheet…" (optional argument: the file or folder it goes next to / into). */
const NEW_SPREADSHEET = 'spreadsheets.newSpreadsheet';

/** Stores an edit of spreadsheet `path`: its bytes, and its Typst file next to it (`typstPath`); a refusal is an error message. */
function save({ project, window, workspace }: ExtensionContext, path: ProjectPath, { bytes, typst: content }: WorkbookEdit): void {
  // deleted or renamed while it was open
  if (!project.has(path)) return;
  const store = (change: FileChange) =>
    void workspace.applyEdit(change).then((problem) => problem && window.showErrorMessage(`${ProjectPath.displayName(change.path)} not saved: ${problem}`));
  store({ kind: 'update', path, content: bytes });
  const target = typstPath(path);
  if (project.content(target) === content) return;
  store(project.has(target) ? { kind: 'update', path: target, content } : { kind: 'create', path: target, content });
}

/**
 * A spreadsheet (`budget.ic`) or its Typst file dropped into a Typst file: the figure of its first sheet (as its Typst
 * file has it; none before that file exists) with the import it needs (`calculateSheetFigure`).
 */
function sheetDrops(project: Pick<Project, 'content'>): DocumentDropEditProvider {
  return {
    provideDocumentDropEdits({ path, text }, use, file) {
      const spreadsheet = droppedSpreadsheet(file);
      const typst = spreadsheet && project.content(typstPath(spreadsheet));
      const sheet = typeof typst === 'string' ? firstSheet(typst) : null;
      if (!spreadsheet || sheet === null) return null;
      const { source, importChange } = calculateSheetFigure(text, { file: path, spreadsheet, sheet, use });
      return { insertText: source, additionalEdit: importChange ? [importChange] : [] };
    },
  };
}

/** The icon of spreadsheet files (where side panels list files). */
const SPREADSHEET_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6h12M2 9.5h12M6 6v7.5M10 6v7.5"/></svg>';

/**
 * Asks for a name (in the folder of `resource`: a file's, or the folder itself) ending in `.ic`
 * (`window.showSaveDialog`) and creates that empty spreadsheet (an empty workbook, saved by the editor on opening),
 * then opens it.
 */
async function newSpreadsheet({ window, workspace }: ExtensionContext, resource = window.activeFile): Promise<void> {
  const target = await window.showSaveDialog({ title: 'New spreadsheet', defaultUri: resource, filters: { Spreadsheets: ['ic'] } });
  if (!target) return;
  const problem = await workspace.applyEdit({ kind: 'create', path: target, content: new Uint8Array() });
  if (problem) void window.showErrorMessage(`${ProjectPath.displayName(target)} not created: ${problem}`);
  else window.showDocument(target);
}
