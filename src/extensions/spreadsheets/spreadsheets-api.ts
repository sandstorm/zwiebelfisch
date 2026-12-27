// What the spreadsheets extension offers other extensions. See spreadsheets in spreadsheets.ts.
import type { Disposable } from '../../core/disposable/disposable';
import type { Event } from '../../core/event-emitter/event-emitter';
import type { ProjectPath } from '../../core/paths/paths';
import type { User } from '../../core/user/user';
import { extensionId } from '../../hosts/extension-host/extension-host';

export const SPREADSHEETS = extensionId<SpreadsheetsApi>('spreadsheets');

export interface SpreadsheetsApi {
  /** Spreadsheets are edited together with others through `sharing`, until disposed. */
  shareEdits(sharing: SpreadsheetSharing): Disposable;
}

export interface SpreadsheetSharing {
  /** Settles once `join` can be called with success (the room is joined); spreadsheets already open then join, too. */
  readonly ready: Promise<void>;
  /** Joins whoever edits the spreadsheet `path`; null while there is nobody to share with (not in a room). */
  join(path: ProjectPath, options: JoinOptions): SharedEdits | null;
}

export interface JoinOptions {
  /** The file as the project has it: what is edited unless the others are further. */
  readonly file: Uint8Array;
  /** The format of file and diffs (IronCalc's version): edits in another one cannot be read. */
  readonly format: string;
  /** Whether the user may write the file. */
  readonly mayWrite: boolean;
}

/**
 * The edits of one spreadsheet by everyone who has it open, in one order: whoever applies `diffs` to `start` in that
 * order has the same spreadsheet as the others. An edit of someone else may come in before one made here.
 */
export interface SharedEdits {
  /** The file the edits start from; another one once they are started anew. */
  readonly start: Uint8Array;
  readonly diffs: readonly Uint8Array[];
  append(diffs: Uint8Array): void;
  /** Fires when others changed `diffs` or `start`. */
  readonly onDidChange: Event<void>;
  /** Starts anew from `file`, which has all edits so far, if nobody else is here (so that `diffs` do not grow forever). */
  compact(file: Uint8Array): void;

  /** Whether this client is the one that writes the file: one of those who have it open does. */
  readonly isWriter: boolean;
  /** Whether the file was written with all of `diffs`. */
  readonly isSaved: boolean;
  /** Tells that `file`, with all of `diffs`, is written now. */
  saving(file: Uint8Array): void;

  /** Shows the others what is selected here. */
  select(selection: SheetSelection): void;
  /** What the others have selected. */
  readonly others: readonly OtherSelection[];
  /** Fires when someone comes, goes or selects something else: `others`, `isWriter`. */
  readonly onDidChangeOthers: Event<void>;
  /** Leaves. */
  dispose(): void;
}

/** Selected cells: the sheet's id, and first row, first column, last row, last column (1-based, in any direction). */
export interface SheetSelection {
  readonly sheet: number;
  readonly range: readonly [number, number, number, number];
}

export interface OtherSelection extends SheetSelection {
  /** Tells users apart. */
  readonly id: string;
  readonly user: Required<User>;
}
