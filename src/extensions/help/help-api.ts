// What the help extension offers other extensions. See help in help.ts.
import type { Disposable } from '../../core/disposable/disposable';
import { extensionId } from '../../hosts/extension-host/extension-host';
import type { DocumentFilter } from '../../hosts/languages/languages';

export const HELP = extensionId<HelpApi>('help');

export interface HelpApi {
  /**
   * Adds `sheet` until disposed: the help panel shows it while a file `filter` matches is shown (no `language`: every
   * file), several in registration order.
   */
  registerSheet(filter: DocumentFilter, sheet: HelpSheet): Disposable;
}

/** A cheat sheet of a language, what to write in it ready to insert: plain data, which the help panel renders (no markup). */
export interface HelpSheet {
  /** "Typst basics". */
  readonly title: string;
  readonly sections: readonly HelpSection[];
  /** Where to read more. */
  readonly links?: readonly HelpLink[];
}

export interface HelpSection {
  /** "Headings". */
  readonly title: string;
  readonly rows: readonly HelpRow[];
}

/** One thing to write: what it looks like, what it does, and what inserting it puts into the text. */
export interface HelpRow {
  /** The text as shown (`= Heading`). */
  readonly snippet: string;
  /** What it does ("A heading; more `=`, a deeper level"). */
  readonly description: string;
  /** What inserting the row (drag, Enter) puts into the text; default: `snippet`. */
  readonly insert?: string;
}

export interface HelpLink {
  readonly label: string;
  /** An absolute URL; opens in a new tab. */
  readonly href: string;
}
