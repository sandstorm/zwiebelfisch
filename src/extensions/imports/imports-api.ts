// What the imports extension offers other extensions. See imports in imports.ts.
import type { Disposable } from '../../core/disposable/disposable';
import { extensionId } from '../../hosts/extension-host/extension-host';

export const IMPORTS = extensionId<ImportsApi>('imports');

export interface ImportsApi {
  /**
   * Says where a name that Typst uses comes from, until disposed: `mermaid` from `@preview/merman:0.4.0`. Pasted text
   * that uses it gets the import. An extension registers the names of its own constructs.
   */
  registerSource(source: ImportSource): Disposable;
}

/** A name and the module it is imported from (`mermaid`, `@preview/merman:0.4.0`). */
export interface ImportSource {
  readonly name: string;
  /** The module as an import writes it: a package (`@preview/merman:0.4.0`). */
  readonly module: string;
}
