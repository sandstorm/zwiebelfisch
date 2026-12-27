// @vitest-environment jsdom
// Tests for spreadsheets.ts in the composed hosts (Widget): whose edits an open spreadsheet shares (the workbook and the
// preview faked: neither runs in jsdom).
import { expect, it, vi } from 'vitest';
import { Disposable } from '../../core/disposable/disposable';
import { ProjectPath } from '../../core/paths/paths';
import { Project } from '../../core/project/project';
import { Widget } from '../../editor/widget/widget';
import { spreadsheets } from './spreadsheets';
import { SPREADSHEETS } from './spreadsheets-api';
import type { WorkbookOptions } from './window/workbook';

vi.mock('../../hosts/preview/preview', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Preview: class {
    update() {}
    onDidRender = () => new Disposable(() => {});
    dispose() {}
  },
}));
vi.mock('./window/workbook', () => ({
  WORKBOOK_STYLE_SHEET: '',
  mountWorkbook: async (_container: HTMLElement, { join }: WorkbookOptions) => {
    join('1');
    return { dispose() {} };
  },
}));

it('a spreadsheet open already joins the others once the room is joined', async () => {
  const path = ProjectPath.of('/a.ic');
  const file = new Uint8Array([1]);
  const widget = new Widget(document.body.appendChild(document.createElement('div')), new Project(ProjectPath.of('/main.typ'), { '/main.typ': '', '/a.ic': file }), {});
  const join = vi.fn(() => null);
  let joined = () => {};
  const ready = new Promise<void>((resolve) => (joined = resolve));
  const room = {
    id: 'room',
    activate: ({ extensions, subscriptions }: Parameters<ReturnType<typeof spreadsheets>['activate']>[0]) =>
      void subscriptions.push(extensions.getExtension(SPREADSHEETS)!.exports.shareEdits({ ready, join })),
  };
  widget.activate([spreadsheets(), room]);
  widget.window.showDocument(path);
  await vi.waitFor(() => expect(join).toHaveBeenCalledTimes(1));
  joined();
  await vi.waitFor(() => expect(join).toHaveBeenCalledTimes(2));
  expect(join).toHaveBeenLastCalledWith(path, { file, format: '1', mayWrite: true });
});
