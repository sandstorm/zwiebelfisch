// Tests for shared-spreadsheets.ts: Y.Docs connected in-process; files and diffs are any bytes here (IronCalc's: the
// spreadsheets extension's SharedModel).
import { describe, expect, it, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { ProjectPath } from '../../../core/paths/paths';
import { connect, connectAwareness } from '../model/in-process';
import { SharedSpreadsheets } from './shared-spreadsheets';

const PATH = ProjectPath.of('/a.ic');
const FILE = new Uint8Array([1]);
const OTHER_FILE = new Uint8Array([2]);
const [ONE, TWO] = [new Uint8Array([10]), new Uint8Array([20])];

function user(name: string, sharesFiles = true) {
  const ydoc = new Y.Doc();
  const awareness = new Awareness(ydoc);
  awareness.setLocalStateField('user', { name, color: '#123456' });
  const spreadsheets = new SharedSpreadsheets(ydoc, awareness, sharesFiles);
  const open = (file = FILE, options: { format?: string; mayWrite?: boolean } = {}) => spreadsheets.join(PATH, { file, format: '1', mayWrite: true, ...options });
  return { ydoc, awareness, spreadsheets, open };
}

function twoUsers(sharesFiles = true) {
  const [ann, bob] = [user('Ann', sharesFiles), user('Bob', sharesFiles)];
  connectAwareness(ann.awareness, bob.awareness);
  connect(ann.ydoc, bob.ydoc);
  return { ann, bob };
}

it("tells the others' edits, not one's own", () => {
  const { ann, bob } = twoUsers();
  const [a, b] = [ann.open(), bob.open()];
  const [changedA, changedB] = [vi.fn(), vi.fn()];
  a.onDidChange(changedA);
  b.onDidChange(changedB);
  a.append(ONE);
  expect([changedA.mock.calls.length, changedB.mock.calls.length]).toEqual([0, 1]);
  expect(b.diffs).toEqual([ONE]);
});

describe('what a spreadsheet opened later goes on from', () => {
  /** Ann edits and leaves; the edit is not in the file yet. */
  function left(sharesFiles = true) {
    const users = twoUsers(sharesFiles);
    const a = users.ann.open();
    a.append(ONE);
    a.dispose();
    return users;
  }

  it('the edits, also those not in the file yet', () => {
    const b = left().bob.open();
    expect([b.start, b.diffs, b.isSaved]).toEqual([FILE, [ONE], false]);
  });

  it('the file, if it was changed elsewhere meanwhile or the edits are of another version of IronCalc', () => {
    const changed = left().bob.open(OTHER_FILE);
    expect([changed.start, changed.diffs]).toEqual([OTHER_FILE, []]);
    const newer = left().bob.open(FILE, { format: '2' });
    expect([newer.start, newer.diffs]).toEqual([FILE, []]);
  });

  it('the edits, whatever the own file is, of those who have it open; always, in a room that shares no files', () => {
    const { ann, bob } = twoUsers();
    ann.open().append(ONE);
    expect(bob.open(OTHER_FILE).diffs).toEqual([ONE]);
    expect(left(false).bob.open(OTHER_FILE).diffs).toEqual([ONE]);
  });

  it('the file with all edits, if someone alone started anew from it', () => {
    const { ann, bob } = twoUsers();
    const a = ann.open();
    a.append(ONE);
    const b = bob.open();
    b.compact(OTHER_FILE);
    expect(b.diffs).toEqual([ONE]);
    a.dispose();
    b.compact(OTHER_FILE);
    expect([b.start, b.diffs]).toEqual([OTHER_FILE, []]);
    // the project's file is without the edit still, and is the one to go on from
    expect(b.isSaved).toBe(false);
    b.dispose();
    expect(ann.open(FILE).start).toEqual(OTHER_FILE);
  });
});

it('takes a new version on the branch, for everyone who has it open', () => {
  const { ann, bob } = twoUsers();
  const [a, b] = [ann.open(), bob.open()];
  a.append(ONE);
  for (const { spreadsheets } of [ann, bob]) spreadsheets.changedOnBranch(PATH, OTHER_FILE);
  b.append(TWO);
  expect([a.start, a.diffs]).toEqual([OTHER_FILE, [TWO]]);
  // the version saved here, committed
  a.saving(FILE);
  a.append(ONE);
  for (const { spreadsheets } of [ann, bob]) spreadsheets.changedOnBranch(PATH, FILE);
  expect(b.diffs).toEqual([TWO, ONE]);
});

describe('who writes the file', () => {
  it('is one of those who have it open and may write it, another one once they left', () => {
    const { ann, bob } = twoUsers();
    const [a, b] = [ann.open(), bob.open()];
    expect([a.isWriter, b.isWriter].filter(Boolean)).toHaveLength(1);
    const [writer, other] = a.isWriter ? [a, b] : [b, a];
    const changed = vi.fn();
    other.onDidChangeOthers(changed);
    writer.dispose();
    expect(changed).toHaveBeenCalled();
    expect(other.isWriter).toBe(true);
    const reader = twoUsers();
    expect(reader.ann.open(FILE, { mayWrite: false }).isWriter).toBe(false);
    expect(reader.bob.open().isWriter).toBe(true);
  });

  it('is everyone, once the room has ended with the spreadsheet open', () => {
    const { ann, bob } = twoUsers();
    const opened = [ann.open(), bob.open()];
    for (const { spreadsheets } of [ann, bob]) spreadsheets.dispose();
    expect(opened.map(({ isWriter }) => isWriter)).toEqual([true, true]);
  });

  it('knows whether all edits are in the file', () => {
    const { ann, bob } = twoUsers();
    const [a, b] = [ann.open(), bob.open()];
    expect(a.isSaved).toBe(true);
    a.append(ONE);
    expect(b.isSaved).toBe(false);
    b.saving(OTHER_FILE);
    expect(a.isSaved).toBe(true);
  });
});

it("tells the others' selections in their colors, not what is no selection", () => {
  const { ann, bob } = twoUsers();
  const [a, b] = [ann.open(), bob.open()];
  a.select({ sheet: 1, range: [2, 1, 3, 4] });
  expect(b.others).toEqual([{ id: String(ann.ydoc.clientID), user: { name: 'Ann', color: '#123456' }, sheet: 1, range: [2, 1, 3, 4] }]);
  expect(a.others).toEqual([]);
  ann.awareness.setLocalStateField('spreadsheet', { path: PATH, mayWrite: true, selection: { sheet: 1, range: ['x'] } });
  expect(b.others).toEqual([]);
});
