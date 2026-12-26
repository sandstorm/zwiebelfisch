// LabelIndex: the read model of a project's labels and the references to them, kept up to date. See labels in ../labels.ts.
import type { Event } from '../../../core/event-emitter/event-emitter';
import { ProjectPath } from '../../../core/paths/paths';
import type { Project } from '../../../core/project/project';
import { ProjectIndex } from '../../../core/project-index/project-index';
import type { TypstDocument } from '../../../core/typst-document/typst-document';
import { calculateReferenceRenames, scanBibliography, scanTypst, type FoundLabel, type Scan } from './scan';

/**
 * The labels of a project's files — Typst labels (`<intro>`, with what they
 * label: a heading and its text, a figure and its caption, …) and the keys of
 * `.bib` bibliographies — and how often each is referenced. Always current for who asks; listeners hear about changes of
 * the label list only, once nothing changed for a moment (see `ProjectIndex`).
 */
export class LabelIndex implements ProjectLabels {
  private readonly index: ProjectIndex<Scan, LabelInfo>;
  readonly onDidChange: Event<void>;

  constructor(private readonly project: Project) {
    this.index = new ProjectIndex(project, {
      scan: (path) => this.scan(path),
      entries: ({ labels }, path) => labels.map((label) => ({ ...label, path })),
    });
    this.onDidChange = this.index.onDidChange;
  }

  labels(): readonly LabelInfo[] {
    return this.index.entries();
  }

  get knownLabels(): readonly LabelInfo[] {
    return this.index.known;
  }

  referenceCount(name: string): number {
    let count = 0;
    for (const scan of this.index.scans().values()) count += scan.references.get(name) ?? 0;
    return count;
  }

  renameReferences(from: string, to: string, except?: TypstDocument): void {
    for (const [path, scan] of this.index.scans()) {
      const document = this.project.document(path);
      if (!document || document === except || !scan.references.has(from)) continue;
      document.change(calculateReferenceRenames(document, from, to), RENAME_ORIGIN);
    }
  }

  /** Stops following the project; listeners hear nothing more. */
  dispose(): void {
    this.index.dispose();
  }

  private scan(path: ProjectPath): Scan | null {
    const document = ProjectPath.isTypst(path) ? this.project.document(path) : undefined;
    if (document) return scanTypst(document);
    const content = ProjectPath.extension(path) === '.bib' ? this.project.content(path) : undefined;
    if (content === undefined) return null;
    return scanBibliography(typeof content === 'string' ? content : new TextDecoder().decode(content));
  }
}

/** A label of the project: its name, what it labels (null: something else), that element's title, and its file. */
export interface LabelInfo extends FoundLabel {
  path: ProjectPath;
}

/** What the Visual editor needs to know about the project's labels (see `LabelIndex`). */
export interface ProjectLabels {
  /** Every label of the project, by file (in the project's order) and then in source order. */
  labels(): readonly LabelInfo[];
  /** The labels as of the last `onDidChange`: for who reads while a key is handled (`labels` may have to read files). */
  readonly knownLabels: readonly LabelInfo[];
  /** How many references (`@name`) to label `name` the project has. */
  referenceCount(name: string): number;
  /** Renames the references to `from` in every Typst file except `except`, one change per file. */
  renameReferences(from: string, to: string, except?: TypstDocument): void;
  /** Whenever `labels()` changed. */
  readonly onDidChange: Event<void>;
}

/** The origin of the changes `renameReferences` makes. */
const RENAME_ORIGIN = 'rename-references';
