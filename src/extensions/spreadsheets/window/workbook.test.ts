// @vitest-environment jsdom
// Tests for workbook.ts: the realm's IronCalc engine (IronCalc itself faked: it needs a browser).
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '../../../core/event-emitter/event-emitter';

const ironCalc = vi.hoisted(() => ({ init: vi.fn<() => Promise<void>>(), model: { flushSendQueue: () => new Uint8Array([0]), toBytes: () => new Uint8Array([2]), canUndo: () => false, canRedo: () => false, getWorksheetsProperties: () => [{ sheet_id: 1 }], getSelectedSheet: () => 0, getSelectedView: () => ({ range: [1, 1, 1, 1] }), setSelectedSheet() {}, setSelectedCell() {}, setSelectedRange() {}, setTopLeftVisibleCell() {}, applyExternalDiffs() {}, pauseEvaluation() {}, resumeEvaluation() {}, evaluate() {}, free() {} } }));

vi.mock('@ironcalc/workbook', () => ({
  init: ironCalc.init,
  IronCalc: () => null,
  Model: class {
    static fromBytes = () => ironCalc.model;
    toBytes = () => new Uint8Array([1]);
    getWorksheetsProperties = () => [{ name: 'Sheet1' }];
    free() {}
  },
}));
vi.mock('@ironcalc/workbook/style.css?inline', () => ({ default: '.ic {}' }));
vi.mock('../model/sheet-figure', () => ({ typeStarterTable: () => {} }));
vi.mock('../model/typst-file', () => ({ spreadsheetTypst: () => '#let sheets = (Sheet1: [])\n' }));

beforeEach(() => {
  vi.resetModules();
  ironCalc.init.mockReset();
});

describe('newWorkbook', () => {
  it('initializes the engine once for all workbooks', async () => {
    ironCalc.init.mockResolvedValue(undefined);
    const { newWorkbook } = await import('./workbook');
    await newWorkbook('a.ic');
    await newWorkbook('b.ic');
    expect(ironCalc.init).toHaveBeenCalledTimes(1);
  });

  it('retries a failed initialization on the next use', async () => {
    ironCalc.init.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const { newWorkbook } = await import('./workbook');
    await expect(newWorkbook('a.ic')).rejects.toThrow('offline');
    await expect(newWorkbook('a.ic')).resolves.toMatchObject({ sheet: 'Sheet1' });
    expect(ironCalc.init).toHaveBeenCalledTimes(2);
  });
});

describe('mountWorkbook', () => {
  it('names the version of IronCalc that is installed as the format of its edits', async () => {
    const { IRONCALC_FORMAT } = await import('./workbook');
    expect(JSON.parse(readFileSync('package.json', 'utf8')).dependencies['@ironcalc/wasm']).toBe(IRONCALC_FORMAT);
  });

  it('reports edits, but no click that changes nothing: an empty queue of diffs is one byte', async () => {
    vi.useFakeTimers();
    ironCalc.init.mockResolvedValue(undefined);
    const { mountWorkbook } = await import('./workbook');
    const container = document.createElement('div');
    const onEdit = vi.fn();
    const mounted = await mountWorkbook(container, { file: new Uint8Array([1]), fileName: 'a.ic', mayWrite: true, onEdit, join: () => null });
    container.dispatchEvent(new Event('pointerup'));
    vi.runAllTimers();
    expect(onEdit).not.toHaveBeenCalled();
    ironCalc.model.flushSendQueue = () => new Uint8Array([1, 2, 3]);
    container.dispatchEvent(new Event('pointerup'));
    vi.runAllTimers();
    expect(onEdit).toHaveBeenCalledTimes(1);
    // closed right after an edit: it is saved all the same
    container.dispatchEvent(new Event('pointerup'));
    mounted.dispose();
    expect(onEdit).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("writes no file without the others' edits: those that wait for the end of a cell's edit", async () => {
    vi.useFakeTimers();
    ironCalc.init.mockResolvedValue(undefined);
    ironCalc.model.flushSendQueue = () => new Uint8Array([0]);
    const { mountWorkbook } = await import('./workbook');
    const container = document.createElement('div');
    const onEdit = vi.fn();
    const others = new EventEmitter<void>();
    const file = new Uint8Array([1]);
    const [own, foreign] = [new Uint8Array([1, 1]), new Uint8Array([1, 2])];
    const edits = { start: file, diffs: [own], isWriter: true, isSaved: false, others: [], append() {}, compact() {}, select() {}, saving() {}, dispose() {}, onDidChange: others.event, onDidChangeOthers: new EventEmitter<void>().event };
    const mounted = await mountWorkbook(container, { file, fileName: 'a.ic', mayWrite: true, onEdit, join: () => edits });
    vi.runAllTimers();
    expect(onEdit).toHaveBeenCalledTimes(1);

    // as IronCalc shows a cell being edited
    container.innerHTML = '<div class="ic-worksheet-editor-wrapper" style="left: 30px"></div>';
    edits.diffs = [foreign, own];
    others.fire();
    vi.runAllTimers();
    expect(onEdit).toHaveBeenCalledTimes(1);

    container.querySelector<HTMLElement>('.ic-worksheet-editor-wrapper')!.style.left = '-9999px';
    container.dispatchEvent(new Event('keyup'));
    vi.runAllTimers();
    expect(onEdit).toHaveBeenCalledTimes(2);
    mounted.dispose();
    vi.useRealTimers();
  });
});
