import { Disposable } from '../../core/disposable/disposable';
import type { Extension } from '../../hosts/extension-host/extension-host';
import { IMPORTS, type ImportsApi, type ImportSource } from './imports-api';
import { calculatePastedImports, copiedImports, IMPORTS_TYPE, parseCopiedImports } from './model/pasted-imports';

/**
 * Imports that follow copied Typst.
 * Pasted text that uses a name the target file neither defines nor imports gets its import, in the same undo step and
 * never as a duplicate: `mermaid(..)` pasted into a file without merman adds `#import "@preview/merman:0.4.0": mermaid`,
 * or adds `mermaid` to an import of merman already there.
 *
 * Where the import comes from:
 * - a copy from a Typst file: the imports of that file the copied text uses, the path written from the target file
 * - text from elsewhere: what extensions register for their constructs (`ImportsApi`)
 *
 * Star imports do not travel.
 */
export function imports(): Extension<ImportsApi> {
  return {
    id: IMPORTS,
    activate({ languages, subscriptions }) {
      const sources = new Set<ImportSource>();
      subscriptions.push(
        languages.registerDocumentPasteEditProvider(
          { language: 'typst' },
          {
            prepareDocumentPaste(document, copied, dataTransfer) {
              const found = copiedImports(document.text, document.path, copied);
              if (found.length > 0) dataTransfer.setData(IMPORTS_TYPE, JSON.stringify(found));
            },
            resolveDocumentPasteEdit(edit, document, ranges, dataTransfer) {
              const copied = parseCopiedImports(dataTransfer.getData(IMPORTS_TYPE));
              const imports = calculatePastedImports(document, { ranges, text: edit.insertText }, copied, [...sources]);
              return { ...edit, additionalEdit: [...(edit.additionalEdit ?? []), ...imports] };
            },
          },
          { providedPasteEditKinds: [] },
        ),
      );
      return {
        registerSource(source) {
          sources.add(source);
          return new Disposable(() => sources.delete(source));
        },
      };
    },
  };
}
