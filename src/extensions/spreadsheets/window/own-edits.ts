// What the user edits in a spreadsheet, for the others. See SharedModel in shared-model.ts.
import type { Model } from '@ironcalc/workbook';

/**
 * An edit as the others get it: a byte that says whether it moves cells, then IronCalc's diffs, which cannot be asked
 * that. It counts for undo: IronCalc undoes at the row, column and sheet number where the edit was made, so after
 * someone else moved cells it would overwrite others.
 */
export type SharedEdit = Uint8Array;

export function movesCells(edit: SharedEdit): boolean {
  return edit[0] === MOVES_CELLS;
}

export function diffsOf(edit: SharedEdit): Uint8Array {
  return edit.subarray(1);
}

/** Collects what is edited in `model`: IronCalc's UI calls its methods directly, so those are replaced on it. */
export class OwnEdits {
  /** Whether an edit since the last `take` moved cells. */
  private isMoving = false;
  /** Whether any edit did: undo may move them back. */
  private hasMoved = false;

  constructor(private readonly model: Model) {
    for (const method of MOVING) {
      this.before(method, () => {
        this.isMoving = true;
        this.hasMoved = true;
      });
    }
    for (const method of ['undo', 'redo'] as const) this.before(method, () => (this.isMoving ||= this.hasMoved));
    for (const method of ['autoFillRows', 'autoFillColumns'] as const) this.redoAfter(method);
  }

  /** What was edited since the last call; null: nothing. */
  take(): SharedEdit | null {
    const diffs = this.model.flushSendQueue();
    const { isMoving } = this;
    this.isMoving = false;
    // an empty queue is one byte: the number of its diffs
    if (diffs.length <= 1) return null;
    const edit = new Uint8Array(diffs.length + 1);
    edit[0] = isMoving ? MOVES_CELLS : 0;
    edit.set(diffs, 1);
    return edit;
  }

  /**
   * Undoes and redoes what `method` did: IronCalc fills in values, then formats, but its diffs say it the other way
   * round, and a formula takes over the format of the cells it refers to. So who filled saw 46384 where the others saw
   * a date. Redoing goes by the diffs.
   */
  private redoAfter(method: 'autoFillRows' | 'autoFillColumns'): void {
    const fill = this.model[method];
    this.model[method] = (area, to) => {
      fill.call(this.model, area, to);
      this.model.undo();
      this.model.redo();
    };
  }

  private before(method: (typeof MOVING)[number] | 'undo' | 'redo', listener: () => void): void {
    const original = this.model[method] as (...args: unknown[]) => void;
    Object.assign(this.model, {
      [method]: (...args: unknown[]) => {
        listener();
        original.apply(this.model, args);
      },
    });
  }
}

/** After these, cells or sheets are at other numbers. */
const MOVING = ['insertRows', 'deleteRows', 'moveRows', 'insertColumns', 'deleteColumns', 'moveColumns', 'newSheet', 'deleteSheet', 'duplicateSheet', 'moveSheet'] as const;
const MOVES_CELLS = 1;
