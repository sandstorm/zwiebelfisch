import { Disposable } from '../disposable/disposable';
import { EventEmitter, type Event } from '../event-emitter/event-emitter';
import type { ProjectPath } from '../paths/paths';
import { perf } from '../perf/perf';
import type { FileChange, Project } from '../project/project';

/**
 * A list read from a project's files and kept up to date, such as its labels or its styles. Every file is scanned once
 * and again after it changed.
 *
 * Typing does not wait for it: changed files are scanned `later` (in the widget: after the next frame), several changes
 * at once.
 * - Who reads (`entries`, `scans`) gets the current state always: files still waiting are scanned right away.
 * - Listeners are told later, and only if the list changed. Reading never calls them, so it is safe
 *   anywhere, also while an editor applies a change.
 */
export class ProjectIndex<Scan, Entry> {
  private readonly scanned = new Map<ProjectPath, Scan>();
  private readonly stale = new Set<ProjectPath>();
  private readonly changed = new EventEmitter<void>();
  readonly onDidChange: Event<void> = this.changed.event;
  private list: readonly Entry[] = [];
  /** The list the listeners know. */
  private told: readonly Entry[];
  private readonly subscription: Disposable;
  private scheduled: Disposable | null = null;

  constructor(
    private readonly project: Project,
    private readonly reader: ProjectIndexReader<Scan, Entry>,
    private readonly later: Later = inLaterTask,
  ) {
    for (const path of project.paths()) this.stale.add(path);
    this.told = this.entries();
    this.subscription = project.onDidChangeFile((change) => this.follow(change));
  }

  /** The entries of every file, in the project's order; the same array until they change. */
  entries(): readonly Entry[] {
    this.refresh();
    return this.list;
  }

  /** What was read from each file. */
  scans(): ReadonlyMap<ProjectPath, Scan> {
    this.refresh();
    return this.scanned;
  }

  /** Stops following the project; listeners hear nothing more. */
  dispose(): void {
    this.subscription.dispose();
    this.scheduled?.dispose();
    this.changed.dispose();
  }

  private follow(change: FileChange): void {
    if (change.kind === 'rename') this.stale.add(change.from);
    this.stale.add(change.path);
    this.scheduled ??= this.later(() => {
      this.scheduled = null;
      this.tell();
    });
  }

  private tell(): void {
    const list = this.entries();
    if (list === this.told) return;
    this.told = list;
    this.changed.fire();
  }

  private refresh(): void {
    if (this.stale.size > 0) perf.span('project.index', () => this.rescan());
  }

  private rescan(): void {
    for (const path of this.stale) {
      const scan = this.reader.scan(path);
      if (scan === null) this.scanned.delete(path);
      else this.scanned.set(path, scan);
    }
    this.stale.clear();
    const list = this.project.paths().flatMap((path) => (this.scanned.has(path) ? this.reader.entries(this.scanned.get(path)!, path) : []));
    if (JSON.stringify(list) !== JSON.stringify(this.list)) this.list = list;
  }
}

/** Calls `run` once, later; disposing the result calls it off. The widget's is `afterFrame`. */
export type Later = (run: () => void) => Disposable;

const inLaterTask: Later = (run) => {
  const timer = setTimeout(run);
  return new Disposable(() => clearTimeout(timer));
};

/** How an index reads files. */
export interface ProjectIndexReader<Scan, Entry> {
  /** Reads the file at `path`; null when it has nothing for this index, or is gone. */
  scan(path: ProjectPath): Scan | null;
  /** The entries of the file at `path`, from its scan. */
  entries(scan: Scan, path: ProjectPath): Entry[];
}
