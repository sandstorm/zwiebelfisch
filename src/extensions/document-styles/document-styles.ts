import { EventEmitter } from '../../core/event-emitter/event-emitter';
import type { Memento, Extension } from '../../hosts/extension-host/extension-host';
import type { Workspace } from '../../hosts/extension-host/workspace/workspace';
import { svg } from '../../hosts/visual-editor/visual-editor';
import css from './document-styles.css?inline';
import { styledText } from './visual-editor/styled-text';
import { DocumentFonts } from './window/document-fonts';

/**
 * The Visual editor's text as the compiled document sets it: font, size, weight, color, line height and the space
 * between paragraphs, the grounds and frames of blocks, the fills, lines and column widths of tables, so a
 * `#show heading: ..` or a template's font shows where one writes.
 *
 * It is measured on the compiled pages, not read from the `#set` and `#show` rules: whatever makes the text look so
 * (a template, a package) is in it. An approximation, as the browser breaks lines on its own; pages and columns
 * are not shown. While the document has errors, the last styles stay.
 *
 * On as the setting `documentStyles.show` says, else as this viewer chose last, else on. The command
 * `documentStyles.toggle` (a button in the Visual editor's toolbar, "Document styles" in the View menu) switches it.
 */
export function documentStyles(): Extension {
  return {
    id: 'document-styles',
    contributes,
    activate({ project, preview, commands, window, workspace, globalState, visualEditor, subscriptions }) {
      let shown = configuredShown(workspace, globalState);
      const changed = new EventEmitter<void>();
      const fonts = new DocumentFonts(window.ownerDocument);
      const show = (on: boolean) => {
        shown = on;
        changed.fire();
      };
      const toggle = { command: TOGGLE, title: 'Document styles', toggled: () => shown };
      subscriptions.push(
        changed,
        fonts,
        window.registerStyleSheet(css),
        window.registerMenuItem('window/view', { ...toggle, group: 'editor' }),
        window.registerMenuItem('visualEditor/toolbar', { ...toggle, icon: ICON, group: '7_view', order: 10 }),
        preview.onDidRender(() => changed.fire()),
        visualEditor.registerTiptapExtension(({ document }) =>
          styledText({
            shown: () => shown,
            styles: async (ranges) => {
              const path = project.pathOf(document);
              const set = path ? await preview.textStyles(path, ranges, document.text) : null;
              if (set) fonts.add(set.fonts);
              return set;
            },
            onDidChange: changed.event,
          }),
        ),
        commands.registerCommand(TOGGLE, () => {
          void globalState.update(SHOWN_KEY, !shown);
          show(!shown);
        }),
        workspace.onDidChangeConfiguration((event) => {
          if (event.affectsConfiguration('documentStyles.show')) show(configuredShown(workspace, globalState));
        }),
      );
    },
  };
}

/** Shows the text of every Visual editor in the document's styles or the editor's own (the viewer's choice, kept for later visits). */
const TOGGLE = 'documentStyles.toggle';

/** Its setting `documentStyles.show` and its command. */
const contributes: Extension['contributes'] = {
  configuration: {
    properties: {
      'documentStyles.show': {
        type: 'boolean',
        default: true,
        description:
          "Whether the Visual editor shows text in the document's fonts, sizes, colors and spacing. Unset: what this viewer chose last (kept across visits), else `true`.",
      },
    },
  },
  commands: [{ command: TOGGLE, title: 'Document styles in the Visual editor on / off' }],
};

/** The host's value of `documentStyles.show`, else the viewer's last choice, else the default (on). */
function configuredShown(workspace: Workspace, globalState: Memento): boolean {
  const setting = workspace.getConfiguration('documentStyles').inspect<boolean>('show');
  const chosen = globalState.get<unknown>(SHOWN_KEY);
  return setting?.globalValue ?? (typeof chosen === 'boolean' ? chosen : undefined) ?? setting?.defaultValue ?? true;
}

/** Where the viewer's last choice is kept (`globalState`). */
const SHOWN_KEY = 'show';

/** A page with a heading and text. */
const ICON = svg('<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6M9 16h4"/>');
