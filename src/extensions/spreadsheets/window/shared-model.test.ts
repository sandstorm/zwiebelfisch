// Tests for shared-model.ts over IronCalc's own engine: several users edit one spreadsheet, their edits in a Y.Array as
// in a room (the collaboration extension's SharedSpreadsheets).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initIronCalc, { Model } from '@ironcalc/wasm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { SharedEdits } from '../spreadsheets-api';
import { SharedModel } from './shared-model';

let FILE: Uint8Array;

beforeAll(async () => {
  await initIronCalc({ module_or_path: readFileSync(createRequire(import.meta.url).resolve('@ironcalc/wasm').replace(/[^/]*$/, 'wasm_bg.wasm')) });
  const model = new Model('a', 'en', 'UTC', 'en');
  for (const row of [1, 2, 3]) model.setUserInput(0, row, 1, String(row));
  model.setUserInput(0, 5, 1, '=SUM(A1:A3)');
  FILE = model.toBytes();
});

/** Someone who has the spreadsheet open; what they edit reaches the others with `sync`. */
function user(diffs: readonly Uint8Array[] = [], clientID?: number) {
  const ydoc = new Y.Doc();
  if (clientID) ydoc.clientID = clientID;
  const list = ydoc.getArray<Uint8Array>('diffs');
  list.push([...diffs]);
  const edits = {
    start: FILE,
    get diffs() {
      return list.toArray();
    },
    append: (added: Uint8Array) => list.push([added]),
    compact(file: Uint8Array) {
      this.start = file;
      list.delete(0, list.length);
    },
  };
  const shared = new SharedModel(edits as unknown as SharedEdits, (bytes) => Model.fromBytes(bytes, 'en'));
  const type = (row: number, text: string) => (shared.model.setUserInput(0, row, 1, text), shared.push());
  return { ydoc, edits, shared, type, column: () => columnOf(shared.model) };
}

/** Everyone gets everyone's edits. */
function sync(...users: ReturnType<typeof user>[]): void {
  for (const { shared } of users) shared.push();
  for (const { ydoc } of users) for (const other of users) if (other.ydoc !== ydoc) Y.applyUpdate(other.ydoc, Y.encodeStateAsUpdate(ydoc));
  for (const { shared } of users) shared.pull();
}

/** Expects that all have the same spreadsheet, and that whoever opens it now has it, too. */
function expectSame(users: ReturnType<typeof user>[], when: string): void {
  const [first, ...others] = [...users, user(users[0].edits.diffs)].map(({ shared }) => everythingIn(shared.model));
  for (const other of others) expect(other, when).toEqual(first);
}

/** The first column as shown, up to its last cell in use. */
function columnOf(model: Model): string {
  return Array.from({ length: 9 }, (_, i) => model.getFormattedCellValue(0, i + 1, 1)).join(' ').trimEnd();
}

/** Numbers from 0 to below `n`, the same ones for the same `seed`. */
function randomNumbers(seed: number): (n: number) => number {
  let state = seed * 7919;
  return (n) => {
    state = (state * 48271) % 2147483647;
    return Math.floor((state / 2147483647) * n);
  };
}

/**
 * One edit of any kind the UI has; one that is not possible (deleting the last sheet) is none. Without undo: it is right
 * only if no others' edits are on the way.
 */
function editAtRandom(model: Model, random: (n: number) => number): void {
  const sheet = random(model.getWorksheetsProperties().length);
  const [row, column, count] = [1 + random(8), 1 + random(5), 1 + random(2)];
  const area = { sheet, row, column, width: 1 + random(3), height: 1 + random(3) };
  const cell = `${'ABCDE'[random(5)]}${1 + random(8)}`;
  const type = (text: string) => model.setUserInput(sheet, row, column, text);
  const edits: (() => void)[] = [
    () => type(String(random(100))),
    () => type(['text', '12.5%', 'TRUE', '2026-12-27', ''][random(5)]),
    () => type(`=${cell}+1`),
    () => type(`=SUM(A1:${cell})`),
    () => type(`=Sheet1!${cell}*2`),
    () => model.insertRows(sheet, row, count),
    () => model.deleteRows(sheet, row, count),
    () => model.insertColumns(sheet, column, count),
    () => model.deleteColumns(sheet, column, count),
    () => model.moveRows(sheet, row, 1, 1),
    () => model.moveColumns(sheet, column, 1, 1),
    () => model.updateRangeStyle(area, 'font.b', String(random(2) === 0)),
    () => model.updateRangeStyle(area, 'num_fmt', '0.00'),
    () => model.rangeClearContents(sheet, row, column, row + 1, column + 1),
    () => model.rangeClearAll(sheet, row, column, row + 1, column + 1),
    () => model.autoFillRows(area, row + 5),
    () => model.autoFillColumns(area, column + 4),
    () => model.setColumnsWidth(sheet, column, column, 50 + random(100)),
    () => model.setRowsHeight(sheet, row, row, 20 + random(50)),
    () => model.setFrozenRowsCount(sheet, random(3)),
    () => model.newSheet(),
    () => model.deleteSheet(sheet),
    () => model.renameSheet(sheet, `Name${random(5)}`),
    () => model.newDefinedName(`name${random(5)}`, null, `Sheet1!$A$${row}`),
  ];
  attempt(edits[random(edits.length)]);
}

/** Runs an edit that may be impossible: the UI shows the message then, or does not offer it. */
function attempt(edit: () => void): void {
  try {
    edit();
  } catch {
    // none
  }
}

/** All that is edited: the sheets, their cells (what was typed, the value, the style), sizes, names. */
function everythingIn(model: Model): unknown {
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  return {
    names: model.getDefinedNameList(),
    sheets: model.getWorksheetsProperties().map((properties, sheet) => ({
      properties,
      frozen: model.getFrozenRowsCount(sheet),
      widths: upTo(9).map((column) => model.getColumnWidth(sheet, column)),
      heights: upTo(16).map((row) => model.getRowHeight(sheet, row)),
      cells: upTo(16).map((row) =>
        upTo(9).map((column) => [model.getCellContent(sheet, row, column), model.getFormattedCellValue(sheet, row, column), JSON.stringify(model.getCellStyle(sheet, row, column))].join(' ')),
      ),
    })),
  };
}

/** More of them find rarer cases: `ZWF_RANDOM_RUNS=1000 pnpm exec vitest run shared-model`. */
const RANDOM_RUNS = Number(process.env.ZWF_RANDOM_RUNS ?? 25);

describe('SharedModel', () => {
  it("shows the others' edits, calculated anew, and undoes only one's own", () => {
    const [a, b] = [user(), user()];
    a.type(1, '10');
    b.type(2, '20');
    sync(a, b);
    expect([a.column(), b.column()]).toEqual(['10 20 3  33', '10 20 3  33']);
    // whoever was not built anew has their history
    const undoing = a.shared.model.canUndo() ? a : b;
    undoing.type(3, '0');
    undoing.shared.model.undo();
    sync(a, b);
    expect([a.column(), b.column()]).toEqual(['10 20 3  33', '10 20 3  33']);
  });

  it('is the same for all after edits at the same time: the same cell, a row inserted above another one\'s cell', () => {
    const [a, b] = [user(), user()];
    a.type(1, '10');
    a.shared.model.insertRows(0, 2, 1);
    b.type(1, '99');
    b.type(3, '33');
    sync(a, b);
    expect(a.column()).toBe(b.column());
    a.type(1, '7');
    sync(a, b);
    expect(a.column()).toMatch(/^7 /);
    expect(b.column()).toBe(a.column());
  });

  it.each(Array.from({ length: RANDOM_RUNS }, (_, i) => i + 1))('is the same for all whatever is edited, with edits on the way for a while (random run %i)', (seed) => {
    const random = randomNumbers(seed);
    // Yjs orders edits at the same time by these
    const users = [1, 2, 3].map(() => user([], 1 + random(1e9)));
    for (let step = 1; step <= 60; step++) {
      const { shared, ydoc } = users[random(users.length)];
      if (random(5) === 0) {
        sync(...users);
        attempt(() => (random(3) > 0 ? shared.model.undo() : shared.model.redo()));
        sync(...users);
      }
      editAtRandom(shared.model, random);
      // each on its own, as the UI does: of several sent together, the others lose those after one that fails
      shared.push();
      // as the UI does, here after a crash
      if (shared.needsNewModel) shared.pull();
      // now and then one gets what another one has, or all have everything
      const other = users[random(users.length)];
      if (random(3) === 0 && other.ydoc !== ydoc) {
        Y.applyUpdate(other.ydoc, Y.encodeStateAsUpdate(ydoc));
        other.shared.pull();
      }
      if (step % 20 > 0) continue;
      sync(...users);
      expectSame(users, `step ${step}`);
    }
  });

  it("undoes no other cell than one's own: not at all once someone else moved cells, but after they typed", () => {
    const [a, b] = [user(), user()];
    a.type(3, '30');
    sync(a, b);
    b.type(2, '20');
    sync(a, b);
    expect(a.shared.model.canUndo()).toBe(true);
    b.shared.model.insertRows(0, 1, 1);
    sync(a, b);
    expect(a.shared.model.canUndo()).toBe(false);
    a.shared.model.undo();
    sync(a, b);
    expect([a.column(), b.column()]).toEqual([' 1 20 30  51', ' 1 20 30  51']);

    // undoing that moves the cells back: for the other one, too
    a.type(2, '10');
    sync(a, b);
    b.shared.model.undo();
    sync(a, b);
    expect(a.shared.model.canUndo()).toBe(false);
  });

  it('shows filled cells alike to who fills and to the others, and undoes the filling as one', () => {
    const [a, b] = [user(), user()];
    a.shared.model.setUserInput(0, 2, 2, '2026-12-27');
    a.shared.model.setUserInput(0, 1, 3, '=B1+1');
    a.shared.model.autoFillRows({ sheet: 0, row: 1, column: 3, width: 1, height: 1 }, 2);
    sync(a, b);
    for (const { shared } of [a, b]) expect(shared.model.getFormattedCellValue(0, 2, 3)).toBe('2026-12-28');
    a.shared.model.undo();
    sync(a, b);
    for (const { shared } of [a, b]) expect([shared.model.getCellContent(0, 1, 3), shared.model.getCellContent(0, 2, 3)]).toEqual(['=B1+1', '']);
  });

  it('has the same formulas for all after an undo that brings back a deleted row', () => {
    const [a, b] = [user(), user()];
    const formulas = (model: Model) => Array.from({ length: 12 }, (_, i) => model.getCellContent(0, i + 1, 4));
    for (let row = 1; row <= 12; row++) a.shared.model.setUserInput(0, row, 3, `=A${row}+${row}`);
    a.shared.model.insertColumns(0, 2, 1);
    a.shared.model.deleteRows(0, 5, 1);
    a.shared.model.undo();
    sync(a, b);
    expect(formulas(a.shared.model)[4]).toBe('=A5+5');
    expect(formulas(b.shared.model)).toEqual(formulas(a.shared.model));
  });

  it('keeps the cells selected when it is built anew', () => {
    const [a, b] = [user(), user()];
    a.type(1, '5');
    b.type(1, '6');
    for (const { shared } of [a, b]) shared.model.setSelectedCell(4, 2);
    const before = [a.shared.model, b.shared.model];
    sync(a, b);
    // one of the two had its edit too early
    const anew = [a, b].filter(({ shared }, i) => shared.model !== before[i]);
    expect(anew).toHaveLength(1);
    expect([...anew[0].shared.model.getSelectedCell()]).toEqual([0, 4, 2]);
  });

  it('shows the first sheet once someone else deleted the one shown', () => {
    const [a, b] = [user(), user()];
    a.shared.model.newSheet();
    sync(a, b);
    b.shared.model.setSelectedSheet(1);
    a.shared.model.deleteSheet(1);
    sync(a, b);
    expect(b.shared.model.getSelectedSheet()).toBe(0);
    b.type(1, '10');
    expect(b.column()).toBe('10 2 3  15');
  });

  it('leaves out an edit IronCalc crashes on, also one made here', () => {
    const crash = () => {
      throw new WebAssembly.RuntimeError('unreachable');
    };
    const [a, b] = [user(), user()];
    a.type(1, '10');
    const [bad] = a.edits.diffs;
    const apply = Model.prototype.applyExternalDiffs;
    const crashing = vi.spyOn(Model.prototype, 'applyExternalDiffs').mockImplementation(function (this: Model, diffs) {
      return diffs.every((byte, i) => byte === bad[i + 1]) ? crash() : apply.call(this, diffs);
    });
    a.type(2, '20');
    sync(a, b);
    expect(b.column()).toBe('1 20 3  24');
    crashing.mockRestore();

    const c = user();
    c.type(1, '10');
    c.shared.model.flushSendQueue = crash;
    c.shared.push();
    expect(c.shared.needsNewModel).toBe(true);
    c.shared.pull();
    c.type(2, '0');
    expect(c.column()).toBe('10 0 3  13');
  });

  it('goes on without an edit that cannot be applied', () => {
    const c = user([new Uint8Array([9, 9, 9])]);
    c.type(1, '10');
    expect(c.column()).toBe('10 2 3  15');
  });

  it('starts anew from the file with all edits once there are very many', () => {
    const a = user();
    a.type(1, '10');
    const many = user(Array.from({ length: 2001 }, () => a.edits.diffs[0]));
    expect(many.edits.diffs).toEqual([]);
    many.type(2, '0');
    expect([many.column(), many.shared.needsNewModel]).toEqual(['10 0 3  13', false]);
  });
});
