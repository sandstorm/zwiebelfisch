// What the pdf-export extension offers other extensions. See pdfExport in pdf-export.ts.
import type { Disposable } from '../../core/disposable/disposable';
import type { PdfEntry } from '../../core/typst-engine/typst-engine';
import { extensionId } from '../../hosts/extension-host/extension-host';

export const PDF_EXPORT = extensionId<PdfExportApi>('pdf-export');

export interface PdfExportApi {
  /**
   * Offers a choice for PDF exports (a checkbox), until disposed. An export applies every option, in registration
   * order, each to what the ones before it made. Throws when an option with the same `id` is registered.
   */
  registerOption(option: PdfExportOption): Disposable;
}

/**
 * A choice offered when exporting a PDF (a checkbox next to "Download"; `exportPdf(options)` for hosts), e.g.
 * whether the PDF includes the comments. Each option changes what is compiled, never the documents. Options are
 * checkboxes for now; a later `choices?: { value, label }[]` would make `default` and `value` one of them.
 */
export interface PdfExportOption {
  /** `<extension>.<name>`, e.g. `comments.include`: the key in `exportPdf(options)` and in what is remembered. */
  readonly id: string;
  /** The checkbox's label ("Include comments"). */
  readonly label: string;
  /** A longer explanation, shown as the checkbox's tooltip. */
  readonly description?: string;
  /** Its value until someone chooses otherwise. */
  readonly default: boolean;
  /**
   * What to compile with this option set to `value`, from what the options before it made (see
   * `PdfExportApi.registerOption` for the order). Called for every option, also when it is off.
   */
  apply(entry: PdfEntry, value: boolean): PdfEntry;
}
