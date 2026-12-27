// Tests for shared-model.ts over IronCalc's own engine: several users edit one spreadsheet, their edits in a Y.Array as
// in a room (the collaboration extension's SharedSpreadsheets).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initIronCalc, { Model } from '@ironcalc/wasm';
import { beforeAll, describe, expect, it } from 'vitest';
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
function user(diffs: readonly Uint8Array[] = []) {
  const ydoc = new Y.Doc();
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
  const shared = new SharedModel(edits as unknown as SharedEdits, (bytes) => Model.from_bytes(bytes, 'en'));
  const type = (row: number, text: string) => (shared.model.setUserInput(0, row, 1, text), shared.push());
  return { ydoc, edits, shared, type, column: () => columnOf(shared.model) };
}

/** Everyone gets everyone's edits. */
function sync(...users: ReturnType<typeof user>[]): void {
  for (const { shared } of users) shared.push();
  for (const { ydoc } of users) for (const other of users) if (other.ydoc !== ydoc) Y.applyUpdate(other.ydoc, Y.encodeStateAsUpdate(ydoc));
  for (const { shared } of users) shared.pull();
}

/** The first column as shown, up to its last cell in use. */
function columnOf(model: Model): string {
  return Array.from({ length: 9 }, (_, i) => model.getFormattedCellValue(0, i + 1, 1)).join(' ').trimEnd();
}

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

  it('converges whatever is edited at the same time', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const users = [user(), user(), user()];
    const edits: ((model: Model) => void)[] = [
      (model) => model.setUserInput(0, 1 + random(6), 1, String(random(100))),
      (model) => model.setUserInput(0, 1 + random(6), 1, `=B${1 + random(6)}+1`),
      (model) => model.insertRows(0, 1 + random(4), 1),
      (model) => model.deleteRows(0, 1 + random(4), 1),
      (model) => model.updateRangeStyle({ sheet: 0, row: 1 + random(4), column: 1, width: 2, height: 1 }, 'font.b', 'true'),
      (model) => model.undo(),
    ];
    for (let round = 0; round < 40; round++) {
      for (const { shared } of users) {
        for (let i = random(4); i > 0; i--) edits[random(edits.length)](shared.model);
        shared.push();
      }
      sync(...users);
      const [a, b, c] = users.map(({ column }) => column());
      expect([b, c], `round ${round}`).toEqual([a, a]);
    }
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
    expect([many.column(), many.shared.isOutOfOrder]).toEqual(['10 0 3  13', false]);
  });
});
