// A spreadsheet's IronCalc model, edited together with others. See mountWorkbook in workbook.ts.
import type { Model } from '@ironcalc/workbook';
import type { SharedEdits } from '../spreadsheets-api';

/**
 * Keeps `model` as the others have it. An edit made here is in the model at once and then goes to the others
 * (`push`); theirs are applied as they come (`pull`). All apply the same edits to the same file, but two edits made at
 * the same time come in different orders, and the order counts (the same cell, a cell and an inserted row). So where
 * an edit came in before one that is applied already, the model is built anew from the file and all edits in order.
 */
export class SharedModel {
  /** The current model: another one after a `pull` that says so. */
  model: Model;
  private start: Uint8Array;
  /** The diffs that are in the model, in the order they were applied. */
  private applied: Uint8Array[] = [];

  constructor(
    private readonly shared: SharedEdits,
    /** The model of a file. */
    private readonly open: (file: Uint8Array) => Model,
  ) {
    this.start = shared.start;
    this.model = this.build();
    if (this.applied.length <= MAX_DIFFS) return;
    shared.compact(this.model.toBytes());
    // unless someone else is here: then it goes on as it was
    if (shared.start !== this.start) [this.start, this.applied] = [shared.start, []];
  }

  /** Sends what was edited here since the last call; whether there was anything. */
  push(): boolean {
    const diffs = takeDiffs(this.model);
    if (!diffs) return false;
    this.applied.push(diffs);
    this.shared.append(diffs);
    return true;
  }

  /** Whether `pull` would build the model anew. */
  get isOutOfOrder(): boolean {
    const { diffs, start } = this.shared;
    return !isSame(start, this.start) || this.applied.some((diff, i) => !diffs[i] || !isSame(diff, diffs[i]));
  }

  /** Takes the others' edits; true: `model` is a new one, with the old one's sheet, selection and scroll position. */
  pull(): boolean {
    this.push();
    if (!this.isOutOfOrder) {
      for (const diffs of this.shared.diffs.slice(this.applied.length)) this.apply(this.model, diffs);
      return false;
    }
    const old = this.model;
    this.start = this.shared.start;
    this.applied = [];
    this.model = this.build();
    showAs(old, this.model);
    return true;
  }

  private build(): Model {
    const model = this.open(this.start);
    model.pauseEvaluation();
    for (const diffs of this.shared.diffs) this.apply(model, diffs);
    model.resumeEvaluation();
    model.evaluate();
    // opening may have queued something: nothing of it is an edit
    model.flushSendQueue();
    return model;
  }

  private apply(model: Model, diffs: Uint8Array): void {
    this.applied.push(diffs);
    try {
      model.applyExternalDiffs(diffs);
    } catch (error) {
      // an edit of a sheet someone deleted at the same time: it fails for everyone alike
      console.warn('spreadsheet: an edit could not be applied:', error);
    }
  }
}

/**
 * What was edited in `model` since the last call, as IronCalc's diffs (the UI changes the model directly, and every
 * change queues one); null: nothing. An empty queue is one byte: the number of its diffs.
 */
export function takeDiffs(model: Model): Uint8Array | null {
  const diffs = model.flushSendQueue();
  return diffs.length > 1 ? diffs : null;
}

/** The id of the sheet `model` shows (its index changes as others move and delete sheets). */
export function shownSheet(model: Model): number {
  return model.getWorksheetsProperties()[model.getSelectedSheet()].sheet_id;
}

/** Shows in `model` what `old` shows, as far as it is still there. */
function showAs(old: Model, model: Model): void {
  const id = shownSheet(old);
  const sheet = model.getWorksheetsProperties().findIndex(({ sheet_id }) => sheet_id === id);
  if (sheet < 0) return;
  const { row, column, range, top_row, left_column } = old.getSelectedView();
  model.setSelectedSheet(sheet);
  model.setSelectedCell(row, column);
  model.setSelectedRange(...range);
  model.setTopLeftVisibleCell(top_row, left_column);
}

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]));
}

/** With more diffs, a spreadsheet opened by one alone starts anew: applying 1000 takes some 30 ms. */
const MAX_DIFFS = 2000;
