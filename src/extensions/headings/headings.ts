import { registerChainButton } from '../../hosts/visual-editor/visual-editor';
import type { Extension } from '../../hosts/extension-host/extension-host';
import { SEARCH_EVERYWHERE } from '../search-everywhere/search-everywhere-api';
import css from './headings.css?inline';
import { calculateNumberingToggle } from './model/heading-numbering';
import { HEADING, HEADING_STYLES } from './visual-editor/visual-editor';
import { headingNumbers } from './visual-editor/heading-numbers';
import { headingSearch } from './window/heading-search';

/**
 * Headings (`= Title`) in the Visual editor and in search everywhere.
 * - Heading 1–3 in the text style menu
 * - each heading's number in front of its text, as Typst numbers it in the compiled document
 * - the command `headings.toggleNumbering`: turns the active document's heading numbering on or off
 * - "Headings" (prefix `#`) in search everywhere: every Typst file's headings
 */
export function headings(): Extension {
  return {
    id: 'headings',
    contributes: { commands: [{ command: TOGGLE_NUMBERING, title: 'Number headings on / off', category: 'Headings' }] },
    activate({ project, preview, extensions, commands, window, visualEditor, subscriptions }) {
      subscriptions.push(window.registerStyleSheet(css));
      const everywhere = extensions.getExtension(SEARCH_EVERYWHERE);
      if (everywhere) subscriptions.push(everywhere.exports.registerProvider(headingSearch(project, window)));
      subscriptions.push(
        commands.registerCommand(TOGGLE_NUMBERING, () => {
          const document = window.activeTextEditor?.document;
          if (document) document.change(calculateNumberingToggle(document.text), TOGGLE_NUMBERING);
        }),
      );
      subscriptions.push(
        visualEditor.registerNode(HEADING),
        ...HEADING_STYLES.map((style) => registerChainButton({ commands, window }, 'visualEditor/textStyle', style)),
        visualEditor.registerTiptapExtension(({ document }) =>
          headingNumbers({
            numbers: async () => {
              const path = project.pathOf(document);
              return path ? preview.headingNumbers(path, document.text) : null;
            },
            onDidChange: preview.onDidRender,
          }),
        ),
      );
    },
  };
}

/** Switches heading numbering in the active editor's document on or off (no button: for hosts, menus and search everywhere). */
export const TOGGLE_NUMBERING = 'headings.toggleNumbering';
