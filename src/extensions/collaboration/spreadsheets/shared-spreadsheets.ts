// Spreadsheets edited by several users at once. See Collaboration in ../model/model.ts.
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { EventEmitter } from '../../../core/event-emitter/event-emitter';
import { ProjectPath } from '../../../core/paths/paths';
import type { JoinOptions, OtherSelection, SharedEdits, SheetSelection } from '../../spreadsheets/spreadsheets-api';
import { SPREADSHEETS_MAP } from '../room-protocol';
import { userOf } from '../model/remote-cursors';

/**
 * Shares the edits of open spreadsheets through the Y.Doc map `spreadsheets`: path → the file they start from and the
 * list of IronCalc's diffs since. Yjs gives that list one order for everyone, which is all it does here: diffs are not
 * merged, the later one wins. The file itself is written by one of those who have it open, and shared as every other
 * file is (SharedAssets).
 *
 * Who opens a spreadsheet goes on from the list, also after everyone had left (the last edits may not be in the file).
 * Only if the file was changed elsewhere meanwhile (a merge, an upload) the edits start anew from the file. In a room
 * that does not share files (`sharesFiles`: a plain one) the list is always the newer.
 */
export class SharedSpreadsheets {
  private readonly joined = new Set<Joined>();

  constructor(
    private readonly ydoc: Y.Doc,
    private readonly awareness: Awareness | null,
    private readonly sharesFiles: boolean,
  ) {}

  join(path: ProjectPath, options: JoinOptions): SharedEdits {
    const joined = new Joined({ ydoc: this.ydoc, awareness: this.awareness, path, options, sharesFiles: this.sharesFiles, onLeave: () => this.joined.delete(joined) });
    this.joined.add(joined);
    return joined;
  }

  /** The branch has a new version of the file `path`: whoever has it open goes on from that. */
  changedOnBranch(path: ProjectPath, file: Uint8Array): void {
    for (const joined of this.joined) if (joined.path === path && joined.isWriter) joined.changedOnBranch(file);
  }

  dispose(): void {
    for (const joined of [...this.joined]) joined.dispose();
  }
}

/** One spreadsheet open here. */
class Joined implements SharedEdits {
  readonly path: ProjectPath;
  private readonly entries: Y.Map<unknown>;
  private readonly changed = new EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly othersChanged = new EventEmitter<void>();
  readonly onDidChangeOthers = this.othersChanged.event;
  private left = false;

  constructor(private readonly room: JoinedRoom) {
    this.path = room.path;
    this.entries = room.ydoc.getMap(SPREADSHEETS_MAP);
    if (!this.isUsable()) this.startAnew(room.options.file);
    this.entries.observeDeep(this.onEntries);
    this.publish(null);
    room.awareness?.on('change', this.onAwareness);
  }

  get start(): Uint8Array {
    return this.entry?.get('start') as Uint8Array;
  }

  get diffs(): readonly Uint8Array[] {
    return this.list?.toArray() ?? [];
  }

  append(diffs: Uint8Array): void {
    this.room.ydoc.transact(() => this.list?.push([diffs]), this);
  }

  compact(file: Uint8Array): void {
    if (this.editors().every(({ client }) => client === this.room.awareness?.clientID)) {
      // the project's file is still the one saved last, with all edits or not
      this.startAnew(file, `${this.isSaved ? 0 : -1} ${this.saved.split(' ')[1]}`);
    }
  }

  /** The branch has another version, `file`; unless it is the one saved here. */
  changedOnBranch(file: Uint8Array): void {
    if (!this.isSavedAs(file)) this.startAnew(file);
  }

  /** Edits start from `file`, for everyone. */
  private startAnew(file: Uint8Array, saved = savedAs(0, file)): void {
    const entry = new Y.Map<unknown>();
    this.room.ydoc.transact(() => {
      this.entries.set(this.path, entry);
      entry.set('format', this.room.options.format);
      entry.set('start', file);
      entry.set('diffs', new Y.Array<Uint8Array>());
      entry.set('saved', saved);
    });
  }

  get isWriter(): boolean {
    // after the room has ended, everyone writes their own
    if (!this.room.awareness || this.left) return this.room.options.mayWrite;
    const writers = this.editors().filter(({ mayWrite }) => mayWrite);
    return Math.min(...writers.map(({ client }) => client)) === this.room.awareness.clientID;
  }

  get isSaved(): boolean {
    return this.saved.startsWith(`${this.list?.length} `);
  }

  saving(file: Uint8Array): void {
    this.room.ydoc.transact(() => this.entry?.set('saved', savedAs(this.list?.length ?? 0, file)), this);
  }

  select(selection: SheetSelection): void {
    this.publish(selection);
  }

  get others(): readonly OtherSelection[] {
    const own = this.room.awareness?.clientID;
    return this.editors().flatMap(({ client, selection, state }) => (client !== own && selection ? [{ ...selection, id: String(client), user: userOf(state) }] : []));
  }

  dispose(): void {
    if (this.left) return;
    this.left = true;
    this.entries.unobserveDeep(this.onEntries);
    this.room.awareness?.off('change', this.onAwareness);
    this.room.awareness?.setLocalStateField(AWARENESS_FIELD, null);
    this.changed.dispose();
    this.othersChanged.dispose();
    this.room.onLeave();
  }

  private get entry(): Y.Map<unknown> | null {
    const entry = this.entries.get(this.path);
    return entry instanceof Y.Map ? entry : null;
  }

  private get list(): Y.Array<Uint8Array> | null {
    const list = this.entry?.get('diffs');
    return list instanceof Y.Array ? list : null;
  }

  private get saved(): string {
    return String(this.entry?.get('saved') ?? '');
  }

  /** Whether the room's edits are to go on with, rather than the file. */
  private isUsable(): boolean {
    const { options, sharesFiles } = this.room;
    if (!this.list || !(this.start instanceof Uint8Array) || this.entry?.get('format') !== options.format) return false;
    return !sharesFiles || this.editors().length > 0 || this.isSavedAs(options.file);
  }

  private isSavedAs(file: Uint8Array): boolean {
    return this.saved.endsWith(` ${hash(file)}`);
  }

  /** Everyone who has the spreadsheet open, the user here included. */
  private editors(): Editor[] {
    const states = this.room.awareness?.getStates() ?? new Map<number, Record<string, unknown>>();
    return [...states].flatMap(([client, state]) => {
      const place = state[AWARENESS_FIELD] as Partial<Place> | null | undefined;
      return place?.path === this.path ? [{ client, state, mayWrite: place.mayWrite === true, selection: selectionOf(place.selection) }] : [];
    });
  }

  private publish(selection: SheetSelection | null): void {
    const place: Place = { path: this.path, mayWrite: this.room.options.mayWrite, selection };
    this.room.awareness?.setLocalStateField(AWARENESS_FIELD, place);
  }

  private readonly onEntries = (events: Y.YEvent<Y.AbstractType<unknown>>[], transaction: Y.Transaction): void => {
    if (transaction.origin === this) return;
    // the map itself: this path's entry was replaced; else something in an entry
    const isOurs = events.some(({ path, changes }) => (path.length === 0 ? changes.keys.has(this.path) : path[0] === this.path));
    if (isOurs && this.entry) this.changed.fire();
  };

  private readonly onAwareness = (): void => this.othersChanged.fire();
}

interface JoinedRoom {
  readonly ydoc: Y.Doc;
  readonly awareness: Awareness | null;
  readonly path: ProjectPath;
  readonly options: JoinOptions;
  readonly sharesFiles: boolean;
  onLeave(): void;
}

/** What a client publishes in its awareness state. */
interface Place {
  readonly path: string;
  readonly mayWrite: boolean;
  readonly selection: SheetSelection | null;
}

interface Editor {
  readonly client: number;
  readonly state: Record<string, unknown>;
  readonly mayWrite: boolean;
  readonly selection: SheetSelection | null;
}

const AWARENESS_FIELD = 'spreadsheet';

/** Another client's selection: not trusted to be one. */
function selectionOf(value: unknown): SheetSelection | null {
  const { sheet, range } = (value ?? {}) as Partial<SheetSelection>;
  const isRange = Array.isArray(range) && range.length === 4 && range.every((index) => Number.isInteger(index) && index > 0);
  return isRange && Number.isInteger(sheet) ? { sheet: sheet!, range } : null;
}

/** Which file has how many diffs: as text, so that both are one value of the Y.Map. */
function savedAs(count: number, file: Uint8Array): string {
  return `${count} ${hash(file)}`;
}

/** Tells versions of a file apart (FNV-1a and the length; no secret depends on it). */
function hash(file: Uint8Array): string {
  let value = 0x811c9dc5;
  for (const byte of file) value = Math.imul(value ^ byte, 0x01000193);
  return `${file.length}:${(value >>> 0).toString(16)}`;
}
