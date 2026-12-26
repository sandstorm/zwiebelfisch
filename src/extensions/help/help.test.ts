// @vitest-environment jsdom
// Tests for help.ts in the composed hosts (Widget), with sheets of the test's own (preview mocked: no worker in jsdom): the sheet of the
// shown file's language, switching with the file; inserting a row with Enter into the Source and the Visual editor; the
// drag data of a row; its context menu.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Disposable } from '../../core/disposable/disposable';
import { ProjectPath } from '../../core/paths/paths';
import { Project } from '../../core/project/project';
import { SourceRange } from '../../core/typst-document/typst-document';
import { SOURCE_EDITOR } from '../../hosts/source-editor/source-editor';
import type { WindowApi } from '../../hosts/window/window';
import type { Extension } from '../../hosts/extension-host/extension-host';
import { Widget } from '../../editor/widget/widget';
import { help } from './help';
import { HELP, type HelpApi, type HelpSheet } from './help-api';

vi.mock('../../hosts/preview/preview', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Preview: class {
    update() {}
    onDidRender = () => new Disposable(() => {});
    dispose() {}
  },
}));

const path = ProjectPath.of;

afterEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
});

const TYPST: HelpSheet = {
  title: 'Typst basics',
  sections: [
    { title: 'Emphasis', rows: [{ snippet: '*strong*', description: 'Bold' }, { snippet: 'plain', description: 'Text' }] },
    { title: 'Headings', rows: [{ snippet: '= Heading', description: 'A heading', insert: '= Heading\n' }] },
  ],
  links: [
    { label: 'Typst documentation', href: 'https://typst.app/docs' },
    { label: 'Not shown', href: 'javascript:alert(1)' },
  ],
};
const MERMAID: HelpSheet = { title: 'Mermaid basics', sections: [{ title: 'Flowchart', rows: [{ snippet: 'A --> B', description: 'An arrow' }] }] };

/** Sheets for `typst` and `mermaid` (`.mmd` declared here), as the languages' extensions register them. */
const sheets: Extension = {
  id: 'sheets',
  contributes: { languages: [{ id: 'mermaid', extensions: ['.mmd'] }] },
  activate: ({ extensions, subscriptions }) => {
    const { registerSheet } = extensions.getExtension(HELP)!.exports;
    subscriptions.push(registerSheet({ language: 'typst' }, TYPST), registerSheet({ language: 'mermaid' }, MERMAID));
  },
};

function setup(viewType?: string) {
  const host = document.body.appendChild(document.createElement('div'));
  const project = new Project(path('/main.typ'), { '/main.typ': 'Hello world\n', '/flow.mmd': 'flowchart LR\n', '/logo.png': new Uint8Array() });
  const widget = new Widget(host, project, { viewType });
  let window!: WindowApi;
  let api!: HelpApi;
  widget.activate([help(), sheets, { id: 'probe', activate: (context) => void ((window = context.window), (api = context.extensions.getExtension(HELP)!.exports)) }]);
  const panel = host.querySelector<HTMLElement>('[data-testid=zwf-help]')!;
  const row = (snippet: string) => [...panel.querySelectorAll<HTMLElement>('[role=option]')].find((option) => option.querySelector('code')?.textContent === snippet)!;
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  return { host, project, widget, window, api, panel, row, press, text: () => project.document(path('/main.typ'))!.text };
}

describe('help', () => {
  it('is a left side panel "Help" next to Files, with the sheet of the shown file: a list per section, its links', () => {
    const { host, panel } = setup();
    expect(host.querySelector('[data-testid=zwf-panel-toggle-help]')?.getAttribute('aria-label')).toBe('Help');
    expect(panel.querySelector('h2')?.textContent).toBe('Typst basics');
    const lists = [...panel.querySelectorAll('[role=listbox]')];
    expect(lists.map((list) => panel.querySelector(`#${list.getAttribute('aria-labelledby')}`)?.textContent)).toEqual(['Emphasis', 'Headings']);
    expect([...lists[0].querySelectorAll('[role=option]')].map((option) => option.textContent)).toEqual(['*strong*Bold', 'plainText']);
    expect([...panel.querySelectorAll('a')].map((link) => [link.textContent, link.href, link.target])).toEqual([['Typst documentation', 'https://typst.app/docs', '_blank']]);
  });

  it('switches the sheet with the shown file; a file without one says so', () => {
    const { widget, panel } = setup();
    widget.window.showDocument(path('/flow.mmd'));
    expect(panel.querySelector('h2')?.textContent).toBe('Mermaid basics');
    widget.window.showDocument(path('/logo.png'));
    expect(panel.querySelector('h2')).toBeNull();
    expect(panel.textContent).toBe('No help for this file type.');
    widget.window.showDocument(path('/main.typ'));
    expect(panel.querySelector('h2')?.textContent).toBe('Typst basics');
  });

  it('shows a sheet without a language for every file, from its registration until it is disposed', () => {
    const { widget, api, panel } = setup();
    const titles = () => [...panel.querySelectorAll('h2')].map((heading) => heading.textContent);
    const everywhere = api.registerSheet({}, { title: 'Everywhere', sections: [] });
    expect(titles()).toEqual(['Typst basics', 'Everywhere']);
    widget.window.showDocument(path('/logo.png'));
    expect(titles()).toEqual(['Everywhere']);
    everywhere.dispose();
    expect(titles()).toEqual([]);
  });

  it('a click selects a row (one tab stop, the focus on it); arrows move the selection', () => {
    const { row, press } = setup();
    expect(row('*strong*').tabIndex).toBe(0);
    row('= Heading').click();
    expect(row('= Heading').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(row('= Heading'));
    expect([row('*strong*').tabIndex, row('= Heading').tabIndex]).toEqual([-1, 0]);
    press(row('= Heading'), 'Home');
    expect(document.activeElement).toBe(row('*strong*'));
    press(row('*strong*'), 'End');
    press(row('= Heading'), 'ArrowUp');
    expect(row('plain').getAttribute('aria-selected')).toBe('true');
    expect(row('= Heading').getAttribute('aria-selected')).toBe('false');
  });

  it('Enter inserts the row at the cursor of the Source editor', () => {
    const { window, row, press, text } = setup(SOURCE_EDITOR);
    window.activeTextEditor!.revealRange(SourceRange.of({ from: 6, to: 6 }));
    press(row('*strong*'), 'Enter');
    expect(text()).toBe('Hello *strong*world\n');
    expect(window.activeTextEditor!.selection).toEqual({ from: 14, to: 14 });
  });

  it('Enter inserts the row in the Visual editor, read as Typst: inline into the text, blocks after the paragraph', () => {
    const { window, row, press, text } = setup();
    window.activeTextEditor!.revealRange(SourceRange.of({ from: 5, to: 5 }));
    press(row('plain'), 'Enter');
    expect(text()).toBe('Helloplain world\n');
    press(row('= Heading'), 'Enter');
    expect(text()).toBe('Helloplain world\n\n= Heading\n');
  });

  it('a dragged row carries what it inserts: as text, and for a Typst sheet as Typst for the Visual editor', () => {
    const { widget, row } = setup();
    const drag = (option: HTMLElement) => {
      const data = new Map<string, string>();
      const event = Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: { setData: (type: string, value: string) => data.set(type, value), effectAllowed: 'all' } });
      option.dispatchEvent(event);
      return Object.fromEntries(data);
    };
    expect(row('= Heading').draggable).toBe(true);
    expect(drag(row('= Heading'))).toEqual({ 'text/plain': '= Heading\n', 'application/x-typst-snippet': '= Heading\n' });
    widget.window.showDocument(path('/flow.mmd'));
    expect(drag(row('A --> B'))).toEqual({ 'text/plain': 'A --> B' });
  });

  it('the context menu offers "Insert at cursor" (while a Typst editor is shown) and "Copy"', () => {
    const { host, widget, row, press } = setup();
    const menu = () => [...host.querySelectorAll('[role=menuitem]')].map((item) => item.textContent);
    row('*strong*').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 6 }));
    expect(menu()).toEqual(['Insert at cursor', 'Copy']);
    widget.window.showDocument(path('/flow.mmd'));
    press(row('A --> B'), 'F10', { shiftKey: true });
    expect(menu()).toEqual(['Copy']);
  });

  it('Enter with no Typst editor shown copies the row instead, and says so', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { host, widget, row, press } = setup();
    widget.window.showDocument(path('/flow.mmd'));
    press(row('A --> B'), 'Enter');
    expect(writeText).toHaveBeenCalledWith('A --> B');
    await vi.waitFor(() => expect(host.querySelector('[data-testid=zwf-notifications]')?.textContent).toContain('Copied'));
  });
});
