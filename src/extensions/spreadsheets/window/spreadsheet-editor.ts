// SpreadsheetEditor: a spreadsheet file in the editing area. See spreadsheets in ../spreadsheets.ts.
import type { Disposable } from '../../../core/disposable/disposable';
import { FileContent } from '../../../core/project/project';
import { ProjectPath } from '../../../core/paths/paths';
import type { MountedWorkbook, WorkbookOptions } from './workbook';

/**
 * The editing area of a spreadsheet: a title and IronCalc's workbook UI,
 * loaded (with React and the engine) the first time a spreadsheet is shown.
 * `workbookOptions` says for a path where edits go (the new bytes and the
 * spreadsheet's Typst file, see `spreadsheetTypst`) and who else edits it. IronCalc's styles are registered through
 * `registerStyleSheet` once loaded, until the editor is disposed.
 */
export class SpreadsheetEditor {
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private mounted: MountedWorkbook | null = null;
  private styleSheet: Disposable | null = null;
  /** Bumped by every show and by dispose: a slow load that was overtaken is dropped. */
  private generation = 0;

  constructor(
    parent: HTMLElement,
    private readonly workbookOptions: (path: ProjectPath, file: Uint8Array) => Omit<WorkbookOptions, 'file' | 'fileName'>,
    private readonly registerStyleSheet: (css: string) => Disposable,
  ) {
    const doc = parent.ownerDocument;
    this.root = doc.createElement('div');
    this.root.className = 'zwf-spreadsheets';
    this.root.dataset.testid = 'zwf-spreadsheet';
    this.title = doc.createElement('h2');
    this.title.className = 'zwf-spreadsheets__title';
    this.body = doc.createElement('div');
    this.body.className = 'zwf-spreadsheets__body';
    this.root.append(this.title, this.body);
    parent.append(this.root);
  }

  /** Shows spreadsheet `path` with `content` (its bytes; empty: a new workbook). */
  async show(path: ProjectPath, content: FileContent): Promise<void> {
    const generation = this.unmount();
    this.title.textContent = ProjectPath.displayName(path);
    this.body.textContent = 'Loading spreadsheet…';
    try {
      const { mountWorkbook, WORKBOOK_STYLE_SHEET } = await import('./workbook');
      if (generation !== this.generation) return;
      this.styleSheet ??= this.registerStyleSheet(WORKBOOK_STYLE_SHEET);
      this.body.textContent = '';
      const file = FileContent.bytes(content);
      const mounted = await mountWorkbook(this.body, { file, fileName: ProjectPath.name(path), ...this.workbookOptions(path, file) });
      if (generation === this.generation) this.mounted = mounted;
      else mounted.dispose();
    } catch (error) {
      if (generation === this.generation) this.body.textContent = `This spreadsheet cannot be opened: ${String(error)}`;
    }
  }

  dispose(): void {
    this.unmount();
    this.styleSheet?.dispose();
    this.styleSheet = null;
    this.root.remove();
  }

  private unmount(): number {
    this.mounted?.dispose();
    this.mounted = null;
    return ++this.generation;
  }
}
