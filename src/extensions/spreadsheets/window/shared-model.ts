// A spreadsheet's IronCalc model, edited together with others. See mountWorkbook in workbook.ts.
import type { Model } from '@ironcalc/workbook';
import type { SharedEdits } from '../spreadsheets-api';
import { diffsOf, movesCells, OwnEdits, type SharedEdit } from './own-edits';

/**
 * Keeps `model` as the others have it. An edit made here is in the model at once and then goes to the others
 * (`push`); theirs are applied as they come (`pull`). All apply the same edits to the same file, but two edits made at
 * the same time come in different orders, and the order counts (the same cell, a cell and an inserted row). So where
 * an edit came in before one that is applied already, the model is built anew from the file and all edits in order.
 * So it is, too, when someone else moved cells and there is something to undo here (see SharedEdit): the new model has
 * nothing to undo.
 */
export class SharedModel {
  /** The current model: another one after a `pull` that says so. */
  model: Model;
  private own!: OwnEdits;
  private start: Uint8Array;
  /** The edits that are in the model, in the order they were applied. */
  private applied: SharedEdit[] = [];
  /** IronCalc crashed on an edit made here: `model` cannot be used any more, not even be read. */
  private hasCrashed = false;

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
    const edit = this.hasCrashed ? null : this.takeOwn();
    if (!edit) return false;
    this.applied.push(edit);
    this.shared.append(edit);
    return true;
  }

  private takeOwn(): SharedEdit | null {
    try {
      return this.own.take();
    } catch (error) {
      console.error('spreadsheet: IronCalc crashed on an edit, which is lost:', error);
      this.hasCrashed = true;
      return null;
    }
  }

  /** Whether `pull` would build the model anew. */
  get needsNewModel(): boolean {
    return this.hasCrashed || this.isOutOfOrder || this.wouldUndoWrongly;
  }

  private get isOutOfOrder(): boolean {
    const { diffs, start } = this.shared;
    return !isSame(start, this.start) || this.applied.some((edit, i) => !diffs[i] || !isSame(edit, diffs[i]));
  }

  private get wouldUndoWrongly(): boolean {
    const added = this.shared.diffs.slice(this.applied.length);
    return added.some(movesCells) && (this.model.canUndo() || this.model.canRedo());
  }

  /** Takes the others' edits; true: `model` is a new one, with the old one's sheet, selection and scroll position. */
  pull(): boolean {
    this.push();
    const view = this.hasCrashed ? null : viewOf(this.model);
    const isKept = !this.needsNewModel && this.applyAdded();
    if (!isKept) {
      this.start = this.shared.start;
      this.model = this.build();
    }
    show(this.model, view, !isKept);
    return !isKept;
  }

  /** Applies the edits that came in after all in the model; false: IronCalc crashed. */
  private applyAdded(): boolean {
    const added = this.shared.diffs.slice(this.applied.length);
    this.applied.push(...added);
    return added.every((edit) => apply(this.model, edit));
  }

  /**
   * The model of the file with all edits. One that IronCalc crashes on is left out, or nobody could open the
   * spreadsheet any more; it crashes for everyone alike.
   */
  private build(): Model {
    this.applied = [...this.shared.diffs];
    this.hasCrashed = false;
    const model = this.open(this.start);
    this.own = new OwnEdits(model);
    if (applyAll(model, this.applied)) return model;
    const crashing = new Set<number>();
    for (;;) {
      const next = this.open(this.start);
      this.own = new OwnEdits(next);
      const crashed = this.applied.findIndex((edit, i) => !crashing.has(i) && !apply(next, edit));
      if (crashed < 0) {
        next.flushSendQueue();
        return next;
      }
      crashing.add(crashed);
    }
  }
}

/** Applies all edits, calculating only once; false: IronCalc crashed on one or on the calculation. */
function applyAll(model: Model, edits: readonly SharedEdit[]): boolean {
  model.pauseEvaluation();
  if (!edits.every((edit) => apply(model, edit))) return false;
  try {
    model.resumeEvaluation();
    model.evaluate();
  } catch {
    return false;
  }
  // opening may have queued something: nothing of it is an edit
  model.flushSendQueue();
  return true;
}

/** Applies someone's edit; false: IronCalc crashed on it, and `model` cannot be used any more. */
function apply(model: Model, edit: SharedEdit): boolean {
  try {
    model.applyExternalDiffs(diffsOf(edit));
  } catch (error) {
    // else an edit of, say, a sheet someone deleted at the same time: it fails for everyone alike
    console.warn('spreadsheet: an edit could not be applied:', error);
    return !(error instanceof WebAssembly.RuntimeError);
  }
  return true;
}

/** The id of the sheet `model` shows (its index changes as others move and delete sheets); -1: of none, after an undo removed it. */
export function shownSheet(model: Model): number {
  return model.getWorksheetsProperties()[model.getSelectedSheet()]?.sheet_id ?? -1;
}

/** What a model shows: the sheet's id, the cells selected, the scroll position. */
interface View extends ReturnType<Model['getSelectedView']> {
  readonly id: number;
}

function viewOf(model: Model): View | null {
  const id = shownSheet(model);
  return id < 0 ? null : { ...model.getSelectedView(), id };
}

/**
 * Shows in `model` the sheet of `view`, which others may have moved, or the first one if they deleted it (IronCalc
 * would go on with an index that may be of no sheet); in a new model (`isNew`) also what was selected there.
 */
function show(model: Model, view: View | null, isNew: boolean): void {
  const sheet = model.getWorksheetsProperties().findIndex(({ sheet_id }) => sheet_id === view?.id);
  if (Math.max(sheet, 0) !== model.getSelectedSheet()) model.setSelectedSheet(Math.max(sheet, 0));
  if (!view || sheet < 0 || !isNew) return;
  model.setSelectedCell(view.row, view.column);
  model.setSelectedRange(...view.range);
  model.setTopLeftVisibleCell(view.top_row, view.left_column);
}

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]));
}

/** With more diffs, a spreadsheet opened by one alone starts anew: applying 1000 takes some 30 ms. */
const MAX_DIFFS = 2000;
