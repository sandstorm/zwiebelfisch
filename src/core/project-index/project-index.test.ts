// Tests for project-index.ts.
import { describe, expect, it, vi } from 'vitest';
import { ProjectPath } from '../paths/paths';
import { Project } from '../project/project';
import { ProjectIndex } from './project-index';

const MAIN = ProjectPath.of('/main.typ');
const later = () => new Promise<void>((resolve) => setTimeout(resolve));

/** An index of the words in capitals. */
function setup() {
  const project = new Project(MAIN, { '/main.typ': 'one TWO' });
  const scan = vi.fn((path: ProjectPath) => project.document(path)?.text.match(/\b[A-Z]+\b/g) ?? null);
  const index = new ProjectIndex<string[], string>(project, { scan, entries: (words) => words });
  scan.mockClear();
  const listener = vi.fn();
  index.onDidChange(listener);
  const write = (text: string) => project.document(MAIN)!.setText(text, 'test');
  return { project, index, scan, listener, write };
}

describe('ProjectIndex', () => {
  it('scans a changed file later, once for several changes, then tells the listeners', async () => {
    const { index, scan, listener, write } = setup();
    write('one TWO THREE');
    write('one TWO FOUR');
    expect(scan).not.toHaveBeenCalled();
    await later();
    expect(scan).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(index.entries()).toEqual(['TWO', 'FOUR']);
  });

  it('gives who reads meanwhile the current state, and tells the listeners only later', async () => {
    const { index, scan, listener, write } = setup();
    write('THREE');
    expect(index.entries()).toEqual(['THREE']);
    expect([...index.scans().values()]).toEqual([['THREE']]);
    expect(listener).not.toHaveBeenCalled();
    await later();
    expect(scan).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps its list and tells no one when the entries stay the same', async () => {
    const { index, listener, write } = setup();
    const before = index.entries();
    write('another TWO');
    await later();
    expect(index.entries()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('forgets deleted files, and tells no one once disposed', async () => {
    const { project, index, listener, write } = setup();
    project.apply({ kind: 'create', path: ProjectPath.of('/a.typ'), content: 'A' });
    expect(index.entries()).toEqual(['TWO', 'A']);
    project.apply({ kind: 'delete', path: ProjectPath.of('/a.typ') });
    expect(index.entries()).toEqual(['TWO']);
    write('THREE');
    index.dispose();
    await later();
    expect(listener).not.toHaveBeenCalled();
  });
});
