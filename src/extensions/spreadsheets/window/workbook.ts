// mountWorkbook and newWorkbook: IronCalc's workbook UI (React) over a spreadsheet's bytes, and a new spreadsheet with
// the starter table. Imported on demand only, as it brings React, the UI and the 2 MB engine. See spreadsheets in
// ../spreadsheets.ts.
import { IronCalc, init, Model } from '@ironcalc/workbook';
import styles from '@ironcalc/workbook/style.css?inline';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { typeStarterTable } from '../model/sheet-figure';
import { spreadsheetTypst } from '../model/typst-file';
import { followColorScheme } from './color-scheme';

/** IronCalc's styles; `mountWorkbook` needs them in the container's root (`window.registerStyleSheet`). */
export const WORKBOOK_STYLE_SHEET: string = styles;

/**
 * Shows IronCalc's workbook UI in `container` for the spreadsheet `bytes`
 * (IronCalc's own format; empty: a new workbook named `name`), styled by
 * `WORKBOOK_STYLE_SHEET`; its menus open inside the container. After every edit
 * (cells, sheets, formats, sizes) `onEdit` gets the new bytes and the Typst file;
 * `fileName` (e.g. `budget.ic`) is named in that file's header.
 */
export async function mountWorkbook(
  container: HTMLElement,
  bytes: Uint8Array,
  fileName: string,
  onEdit: (edit: WorkbookEdit) => void,
): Promise<MountedWorkbook> {
  await loadIronCalcEngine();
  const model = bytes.length > 0 ? Model.from_bytes(bytes, 'en') : new Model(fileName.replace(/\.ic$/, ''), 'en', 'UTC', 'en');
  const edited = () => onEdit({ bytes: model.toBytes(), typst: spreadsheetTypst(model, fileName) });
  if (bytes.length === 0) edited();
  const scheme = followColorScheme(container, () => redrawGrid(container));
  const root = createRoot(container);
  root.render(createElement(IronCalc, { model, rootContainer: container }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (takeDiffs(model)) edited();
    }, SAVE_DELAY);
  };
  const events = ['keyup', 'pointerup', 'paste', 'cut', 'drop', 'change', 'focusout'];
  for (const type of events) container.addEventListener(type, check, true);
  return {
    dispose: () => {
      clearTimeout(timer);
      for (const type of events) container.removeEventListener(type, check, true);
      root.unmount();
      scheme.dispose();
      model.free();
    },
  };
}

/**
 * What was edited in `model` since the last call, as IronCalc's diffs (the UI changes the model directly, and every
 * change queues one); null: nothing. An empty queue is one byte: the number of its diffs.
 */
function takeDiffs(model: Model): Uint8Array | null {
  const diffs = model.flushSendQueue();
  return diffs.length > 1 ? diffs : null;
}

/** A mounted workbook; edits are reported through the `onEdit` given to `mountWorkbook`. */
export interface MountedWorkbook {
  dispose(): void;
}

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
  const model = new Model(fileName.replace(/\.ic$/, ''), 'en', 'UTC', 'en');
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

/** Quiet time after the last edit before it is reported (typing in a cell is many events). */
const SAVE_DELAY = 300;
