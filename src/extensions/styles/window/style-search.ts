// The project's custom styles in search everywhere: applied to the selection. See styles in
// ../styles.ts.
import { ProjectPath } from '../../../core/paths/paths';
import type { TextChange } from '../../../core/typst-document/typst-document';
import { VISUAL_EDITOR } from '../../../hosts/visual-editor/visual-editor';
import type { TextEditor, WindowApi } from '../../../hosts/window/window';
import type { SearchProvider } from '../../search-everywhere/search-everywhere-api';
import type { TypstStyle } from '../model/discover';
import { calculateStyleWrap } from '../model/style-wrap';
import type { ProjectStyles } from '../model/typst-style-index';
import type { StyleApplier } from '../visual-editor/visual-editor';

/**
 * "Styles" (prefix `*`): the project's block and inline styles; picking one applies it to the selection of the Typst
 * editor in use: in the Visual editor as its text style menu does, in the Source editor as text (`#name[selection]`, an
 * empty call at a caret), importing the style where needed. Without a Typst editor, or where the style cannot apply,
 * a message says so.
 */
export function styleSearch(styles: ProjectStyles, applier: Pick<StyleApplier, 'apply'>, window: Pick<WindowApi, 'activeTextEditor' | 'showInformationMessage'>): SearchProvider {
  const apply = (style: TypstStyle) => {
    const editor = window.activeTextEditor;
    // not one text edit for both: the Visual editor's menu wraps whole blocks and toggles inline styles
    const applied = editor && (editor.viewType === VISUAL_EDITOR ? applier.apply(editor.document, style) : wrapInSource(editor, style, styles));
    if (!applied) void window.showInformationMessage(`${style.label} cannot be applied here: select text in a Typst file.`);
  };
  return {
    id: 'styles.styles',
    label: 'Styles',
    prefix: '*',
    order: 50,
    provideItems: () =>
      styles.styles().map((style) => ({
        label: style.label,
        description: `${style.kind === 'block' ? 'Block' : 'Inline'} style · ${ProjectPath.displayName(style.path)}`,
        accept: () => apply(style),
      })),
  };
}

/** Wraps the Source editor's selection in the style's call, with the import, and selects the wrapped text. */
function wrapInSource(editor: TextEditor, style: TypstStyle, styles: ProjectStyles): boolean {
  const { document, selection } = editor;
  const imported = styles.calculateImportChange(document, style, selection.from);
  const wrap = calculateStyleWrap(style.name, selection, imported && imported.from <= selection.from ? added(imported) : 0);
  document.change(imported ? [imported, ...wrap.changes] : wrap.changes, STYLE_APPLY);
  editor.revealRange(wrap.content);
  return true;
}

/** How many characters `change` adds. */
function added(change: TextChange): number {
  return change.insert.length - (change.to - change.from);
}

/** The origin of a style applied in the Source editor. */
const STYLE_APPLY = 'style-apply';
