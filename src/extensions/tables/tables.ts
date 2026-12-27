import { registerChainButton } from '../../hosts/visual-editor/visual-editor';
import type { Extension } from '../../hosts/extension-host/extension-host';
import css from './tables.css?inline';
import { INSERT_TABLE, TABLE, TABLE_BAR, TABLE_EDITS } from './visual-editor/visual-editor';

/**
 * Tables in the Visual editor: `#table(columns: n, ..)` as an editable table, "Insert table" and a bar over the table
 * holding the cursor (rows, columns, merging and splitting cells, header row). The edges of columns can be dragged.
 *
 * Editing a cell changes only that cell's source, resizing a column only `columns`; a table whose shape changed is printed again in the style it was
 * written in, with its `table.cell(..)` spans, the calls around its cells' content (`z(1)[..]`) and its comments. A
 * table that cannot be edited as a grid (lines, a footer, placed cells, a computed `columns` or span) stays a raw box.
 */
export function tables(): Extension {
  return {
    id: 'tables',
    activate(context) {
      const { window, visualEditor, subscriptions } = context;
      subscriptions.push(window.registerStyleSheet(css));
      subscriptions.push(
        visualEditor.registerNode(TABLE),
        registerChainButton(context, 'visualEditor/insert', INSERT_TABLE),
        visualEditor.registerFloatingBar(TABLE_BAR),
        ...TABLE_EDITS.map((button) => registerChainButton(context, TABLE_BAR.id, button)),
      );
    },
  };
}
