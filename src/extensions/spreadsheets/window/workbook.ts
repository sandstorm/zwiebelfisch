// mountWorkbook and newWorkbook: IronCalc's workbook UI (React) over a spreadsheet's bytes, and a new spreadsheet with
// the starter table. Imported on demand only, as it brings React, the UI and the 2 MB engine. See spreadsheets in
// ../spreadsheets.ts.
import { IronCalc, init, Model } from '@ironcalc/workbook';
import styles from '@ironcalc/workbook/style.css?inline';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Disposable } from '../../../core/disposable/disposable';
import { typeStarterTable } from '../model/sheet-figure';
import { spreadsheetTypst } from '../model/typst-file';
import type { SharedEdits } from '../spreadsheets-api';
import { followColorScheme } from './color-scheme';
import { OtherSelections } from './other-selections';
import { SharedModel, shownSheet } from './shared-model';

/** IronCalc's styles; `mountWorkbook` needs them in the container's root (`window.registerStyleSheet`). */
export const WORKBOOK_STYLE_SHEET: string = styles;

/**
 * Shows IronCalc's workbook UI in `container` for a spreadsheet, styled by
 * `WORKBOOK_STYLE_SHEET`; its menus open inside the container. A moment after
 * every edit (cells, sheets, formats, sizes) `onEdit` gets the new bytes and
 * the Typst file. With others (`join`), their edits come in as they make them,
 * what they have selected is shown, and only one of them all writes the file.
 */
export async function mountWorkbook(container: HTMLElement, options: WorkbookOptions): Promise<MountedWorkbook> {
  await loadIronCalcEngine();
  return new Workbook(container, options);
}

export interface WorkbookOptions {
  /** IronCalc's own format; empty: a new workbook named after the file. */
  readonly file: Uint8Array;
  /** `budget.ic`: named in the Typst file's header. */
  readonly fileName: string;
  /** Whether the user may edit it. */
  readonly mayWrite: boolean;
  onEdit(edit: WorkbookEdit): void;
  /** Joins the others who edit it, in IronCalc's `format`; null: edited alone. */
  join(format: string): SharedEdits | null;
}

/** A mounted workbook; edits are reported through the `onEdit` given to `mountWorkbook`. */
export interface MountedWorkbook {
  dispose(): void;
}

class Workbook implements MountedWorkbook {
  private readonly edits: SharedEdits;
  private readonly shared: SharedModel;
  private readonly root: Root;
  private readonly selections: OtherSelections;
  private readonly subscriptions: Disposable;
  /** Of the model shown: the UI is made anew with another one. */
  private generation = 0;
  private checking: ReturnType<typeof setTimeout> | undefined;
  private saving: ReturnType<typeof setTimeout> | undefined;
  private selected = '';

  constructor(
    private readonly container: HTMLElement,
    private readonly options: WorkbookOptions,
  ) {
    const { file, fileName, join } = options;
    this.edits = join(IRONCALC_FORMAT) ?? editedAlone(file);
    this.shared = new SharedModel(this.edits, (bytes) => (bytes.length > 0 ? Model.fromBytes(bytes, 'en') : newModel(fileName)));
    this.selections = new OtherSelections(container, () => this.shared.model, () => this.edits.others);
    this.root = createRoot(container);
    const scheme = followColorScheme(container, () => redrawGrid(container));
    this.subscriptions = Disposable.from(
      scheme,
      this.edits.onDidChange(() => this.takeOthers()),
      this.edits.onDidChangeOthers(() => this.othersChanged()),
      listen(container, EDIT_EVENTS, this.check),
      listen(container, MOVE_EVENTS, this.selections.draw),
      this.selections,
    );
    this.render();
    // a new file, or edits of someone who left before they were saved
    if (file.length === 0) this.save();
    else this.saveSoon();
  }

  dispose(): void {
    clearTimeout(this.checking);
    clearTimeout(this.saving);
    // also what waited for the end of a cell's edit
    this.shared.pull();
    if (!this.edits.isSaved) this.save();
    this.subscriptions.dispose();
    this.edits.dispose();
    this.root.unmount();
    this.shared.model.free();
  }

  private render(): void {
    this.root.render(createElement(IronCalc, { key: this.generation, model: this.shared.model, rootContainer: this.container, canEdit: this.options.mayWrite }));
    this.selections.draw();
  }

  /** The user did something in the UI, which changes the model directly: looks what, once the UI is through with it. */
  private readonly check = (): void => {
    clearTimeout(this.checking);
    this.checking = setTimeout(() => {
      if (this.shared.push()) this.saveSoon();
      // what waited for the end of an edit
      if (this.shared.needsNewModel) this.takeOthers();
      this.select();
      this.selections.draw();
    });
  };

  /** Shows the others' edits; those that need a new model only once no cell is being edited, whose text it would lose. */
  private takeOthers(): void {
    const isEditing = isCellEdited(this.container);
    this.shared.push();
    if (isEditing && this.shared.needsNewModel) return;
    const hadFocus = this.container.contains(this.container.ownerDocument.activeElement);
    const isNew = this.shared.pull();
    if (isNew) this.generation++;
    // rendering the workbook, too, ends the edit of a cell
    if (isEditing) redrawGrid(this.container);
    else this.render();
    if (isNew && hadFocus) requestAnimationFrame(() => this.container.querySelector<HTMLElement>('.ic-workbook-container')?.focus({ preventScroll: true }));
    this.selections.draw();
    this.saveSoon();
  }

  /** Who writes the file may have left before it was written. */
  private othersChanged(): void {
    this.selections.draw();
    this.saveSoon();
  }

  /** Tells the others what is selected, if that changed. */
  private select(): void {
    const { model } = this.shared;
    const selection = { sheet: shownSheet(model), range: model.getSelectedView().range };
    if (JSON.stringify(selection) === this.selected) return;
    this.selected = JSON.stringify(selection);
    this.edits.select(selection);
  }

  private saveSoon(): void {
    if (this.edits.isSaved) return;
    clearTimeout(this.saving);
    this.saving = setTimeout(() => this.edits.isSaved || this.save(), SAVE_DELAY);
  }

  private save(): void {
    // needs a new model: others' edits wait for the end of a cell's edit, and the file would lack them
    if (!this.edits.isWriter || this.shared.needsNewModel) return;
    const { model } = this.shared;
    const bytes = model.toBytes();
    this.edits.saving(bytes);
    this.options.onEdit({ bytes, typst: spreadsheetTypst(model, this.options.fileName) });
  }
}

/** The edits of a spreadsheet nobody else edits. */
function editedAlone(file: Uint8Array): SharedEdits {
  let isSaved = true;
  const diffs: Uint8Array[] = [];
  const never = () => new Disposable(() => {});
  return {
    start: file,
    diffs,
    append(added) {
      diffs.push(added);
      isSaved = false;
    },
    onDidChange: never,
    compact: () => {},
    isWriter: true,
    get isSaved() {
      return isSaved;
    },
    saving: () => void (isSaved = true),
    select: () => {},
    others: [],
    onDidChangeOthers: never,
    dispose: () => {},
  };
}

function newModel(fileName: string): Model {
  return new Model(fileName.replace(/\.ic$/, ''), 'en', 'UTC', 'en');
}

/** Whether the text of a cell is being edited: IronCalc puts the editor over the cell then, else out of sight. */
function isCellEdited(container: HTMLElement): boolean {
  const left = container.querySelector<HTMLElement>('.ic-worksheet-editor-wrapper')?.style.left;
  return !!left && left !== '-9999px';
}

function listen(target: HTMLElement, types: readonly string[], listener: () => void): Disposable {
  for (const type of types) target.addEventListener(type, listener, true);
  return new Disposable(() => types.forEach((type) => target.removeEventListener(type, listener, true)));
}

/** After these the model may have changed. */
const EDIT_EVENTS = ['keyup', 'pointerup', 'paste', 'cut', 'drop', 'change', 'focusout'];
/** After these the grid may show other cells. */
const MOVE_EVENTS = ['scroll', 'keydown', 'pointermove'];

/** IronCalc's version (package.json): its files and diffs may not be readable by another one. */
export const IRONCALC_FORMAT = '0.9.1';

/** What an edit produced: the file's new bytes and its Typst file (see `spreadsheetTypst`). */
export interface WorkbookEdit {
  bytes: Uint8Array;
  typst: string;
}

/** A new spreadsheet: its bytes, its Typst file and the name of its (first) sheet. */
export interface NewWorkbook extends WorkbookEdit {
  sheet: string;
}

/** A new workbook for the file `fileName` (e.g. `table.ic`) with the starter table typed in (`typeStarterTable`). */
export async function newWorkbook(fileName: string): Promise<NewWorkbook> {
  await loadIronCalcEngine();
  const model = newModel(fileName);
  try {
    typeStarterTable(model);
    return { bytes: model.toBytes(), typst: spreadsheetTypst(model, fileName), sheet: model.getWorksheetsProperties()[0].name };
  } finally {
    model.free();
  }
}

/**
 * IronCalc's engine, initialized once per realm (it is a WebAssembly module of the page) and shared by every widget.
 * A failed initialization is forgotten: the next call tries again.
 */
function loadIronCalcEngine(): Promise<void> {
  ironCalcEngine ??= init().then(
    () => undefined,
    (error: unknown) => {
      ironCalcEngine = null;
      throw error;
    },
  );
  return ironCalcEngine;
}

/** The realm's singleton behind `loadIronCalcEngine`: the initialization under way or done; null before or after a failure. */
let ironCalcEngine: Promise<void> | null = null;

/**
 * Makes IronCalc's grid take up changed theme variables. The grid canvas reads them only when it is built, and the
 * worksheet builds it anew on every render; a window resize is what makes it render from outside (its own
 * listener), without losing a cell being edited (re-rendering the workbook would).
 */
function redrawGrid(container: HTMLElement): void {
  container.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));
}

/** Quiet time after the last edit before the file is written. */
const SAVE_DELAY = 300;
