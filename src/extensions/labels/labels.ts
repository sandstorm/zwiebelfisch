import type { Extension } from '../../hosts/extension-host/extension-host';
import { SEARCH_EVERYWHERE } from '../search-everywhere/search-everywhere-api';
import css from './labels.css?inline';
import { LabelIndex } from './model/label-index';
import { renamePastedLabels } from './model/pasted-labels';
import { registerLabelButtons, registerReferences } from './visual-editor/visual-editor';
import { LabelLinks } from './window/label-links';
import { labelSearch } from './window/label-search';

/**
 * Labels (`<intro>`) and the references to them (`@intro`), across the whole project.
 * In every Visual editor:
 * - references show as chips that say what they point to, or that the label is missing
 * - labels show as tags on their blocks, to rename (with every reference) or remove
 * - `@` lists the labels
 *
 * Also: "Labels" in search everywhere; references and `#link(<label>)` as document links to their label in every
 * editor; a pasted label the project has already gets a new name (`<fig:setup-1>`), and so do the references to it in
 * the pasted text, so a paste never makes two labels of one name.
 */
export function labels(): Extension {
  return {
    id: 'labels',
    activate(context) {
      context.subscriptions.push(context.window.registerStyleSheet(css));
      const index = new LabelIndex(context.project);
      context.subscriptions.push(
        index,
        context.languages.registerDocumentLinkProvider({ language: 'typst' }, new LabelLinks(index, context.project)),
        context.languages.registerDocumentPasteEditProvider(
          { language: 'typst' },
          { resolveDocumentPasteEdit: (edit, document, ranges) => ({ ...edit, insertText: renamePastedLabels(edit.insertText, document, ranges, index.labels()) }) },
          { providedPasteEditKinds: [] },
        ),
        registerReferences(context.visualEditor, { labels: index, prompts: context.window }),
        registerLabelButtons(context, { labels: index, prompts: context.window }),
      );
      const everywhere = context.extensions.getExtension(SEARCH_EVERYWHERE);
      if (everywhere) context.subscriptions.push(everywhere.exports.registerProvider(labelSearch(index, context.project, context.window)));
    },
  };
}
