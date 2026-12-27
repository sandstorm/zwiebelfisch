// What other users have selected in a spreadsheet, drawn over IronCalc's grid. See mountWorkbook in workbook.ts.
import type { Model } from '@ironcalc/workbook';
import { textColorOn } from '../../../core/color-scheme/color-scheme';
import { spanOn } from '../model/cell-box';
import type { OtherSelection } from '../spreadsheets-api';
import { shownSheet } from './shared-model';

/**
 * A frame in the user's color around the cells each other user has selected in the sheet shown, with their name.
 * IronCalc has nothing for it, so it is a layer in the element of its grid. The grid tells nobody when it scrolls or
 * is laid out anew: `draw` after everything that may have done so (it draws once per frame).
 */
export class OtherSelections {
  private readonly layer: HTMLElement;
  private frame: number | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly model: () => Model,
    private readonly others: () => readonly OtherSelection[],
  ) {
    this.layer = container.ownerDocument.createElement('div');
    this.layer.className = 'zwf-spreadsheets__others';
  }

  readonly draw = (): void => {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.drawNow();
    });
  };

  dispose(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.layer.remove();
  }

  private drawNow(): void {
    // the grid's own element: gone and made anew with a new model
    const grid = this.container.querySelector('.ic-worksheet-sheet-container');
    if (!grid) return;
    if (this.layer.parentElement !== grid) grid.append(this.layer);
    const model = this.model();
    const id = shownSheet(model);
    this.layer.replaceChildren(...this.others().flatMap((other) => (other.sheet === id ? (this.box(model, other) ?? []) : [])));
  }

  private box(model: Model, { range: [top, left, bottom, right], user }: OtherSelection): HTMLElement | null {
    const sheet = model.getSelectedSheet();
    const { top_row, left_column } = model.getSelectedView();
    const rows = spanOn({ frozen: model.getFrozenRowsCount(sheet), first: top_row, size: (row) => model.getRowHeight(sheet, row) }, top, bottom);
    const columns = spanOn({ frozen: model.getFrozenColumnsCount(sheet), first: left_column, size: (column) => model.getColumnWidth(sheet, column) }, left, right);
    if (!rows || !columns) return null;
    const box = this.layer.ownerDocument.createElement('div');
    box.className = 'zwf-spreadsheets__other';
    box.dataset.name = user.name;
    box.style.setProperty('--zwf-spreadsheets-user', user.color);
    box.style.setProperty('--zwf-remote-text', textColorOn(user.color));
    box.style.top = `${rows.start}px`;
    box.style.left = `${columns.start}px`;
    box.style.width = `${columns.size}px`;
    box.style.height = `${rows.size}px`;
    // no room for the name above the first row
    box.classList.toggle('zwf-spreadsheets__other--first', rows.start < NAME_HEIGHT);
    return box;
  }
}

/** Of the name's flag (px; as spreadsheets.css). */
const NAME_HEIGHT = 14;
