// Tests for shared-assets.ts.
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Project } from '../../../core/project/project';
import { ASSETS_MAP } from '../room-protocol';
import { connect } from './in-process';
import { SharedAssets } from './shared-assets';
import { ProjectPath } from '../../../core/paths/paths';

const path = ProjectPath.of;

const MAIN = path('/main.typ');
const LOGO = new Uint8Array([1, 2, 3]);

function client(files: Record<string, string | Uint8Array> = {}, ydoc = new Y.Doc(), load = vi.fn(async (_path: string) => LOGO)) {
  const project = new Project(MAIN, files);
  return { project, ydoc, load, assets: ydoc.getMap<string | Uint8Array>(ASSETS_MAP), shared: new SharedAssets(project, ydoc, load) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('SharedAssets', () => {
  it('loads the repository files of the room by path', async () => {
    const ydoc = new Y.Doc();
    ydoc.getMap(ASSETS_MAP).set(path('/img/logo.png'), 'sha-logo');
    const { project, load } = client({}, ydoc);
    await settle();
    expect(load).toHaveBeenCalledWith(path('/img/logo.png'));
    expect(project.content(path('/img/logo.png'))).toEqual(LOGO);
  });

  it('shares uploads, renames and deletes both ways', () => {
    const a = client();
    const b = client();
    connect(a.ydoc, b.ydoc);
    a.project.apply({ kind: 'create', path: path('/up.png'), content: new Uint8Array([7]) });
    expect(b.project.content(path('/up.png'))).toEqual(new Uint8Array([7]));
    b.project.apply({ kind: 'rename', from: path('/up.png'), path: path('/img/up.png') });
    expect(a.project.paths()).toEqual([MAIN, path('/img/up.png')]);
    a.project.apply({ kind: 'delete', path: path('/img/up.png') });
    expect(b.project.has(path('/img/up.png'))).toBe(false);
    expect(a.assets.size).toBe(0);
  });

  it('shares a changed file, as a change: an editor that shows it stays open', () => {
    const a = client({ '/data.csv': 'a' });
    const b = client();
    connect(a.ydoc, b.ydoc);
    const kinds: string[] = [];
    b.project.onDidChangeFile((change) => kinds.push(change.kind));
    a.project.apply({ kind: 'update', path: path('/data.csv'), content: 'b' });
    expect(b.project.content(path('/data.csv'))).toEqual(new TextEncoder().encode('b'));
    expect(kinds).toEqual(['update']);
    b.project.apply({ kind: 'update', path: path('/data.csv'), content: 'c' });
    expect(a.project.content(path('/data.csv'))).toEqual(new TextEncoder().encode('c'));
  });

  it('puts a change of a repository file into the room, for the next commit', async () => {
    const ydoc = new Y.Doc();
    ydoc.getMap(ASSETS_MAP).set(path('/a.ic'), 'sha-a');
    const { project, assets } = client({}, ydoc);
    await settle();
    project.apply({ kind: 'update', path: path('/a.ic'), content: new Uint8Array([9]) });
    expect(assets.get(path('/a.ic'))).toEqual(new Uint8Array([9]));
  });

  it('does not share Typst files, and seeds the local other files', () => {
    const { assets } = client({ '/a.typ': 'a', '/data.csv': 'x,y' });
    expect([...assets.keys()]).toEqual(['/data.csv']);
    expect(assets.get(path('/data.csv'))).toEqual(new TextEncoder().encode('x,y'));
  });

  it('shares only the local files `shares` picks; the room still reaches the project', () => {
    const ydoc = new Y.Doc();
    const project = new Project(MAIN, { '/data.csv': 'x,y', '/logo.png': LOGO });
    const assets = ydoc.getMap<string | Uint8Array>(ASSETS_MAP);
    new SharedAssets(project, ydoc, async () => LOGO, { shares: (file) => file.endsWith('.png') });
    expect([...assets.keys()]).toEqual(['/logo.png']);
    project.apply({ kind: 'create', path: path('/refs.bib'), content: '@book{a}' });
    project.apply({ kind: 'rename', from: path('/data.csv'), path: path('/b.png') });
    expect([...assets.keys()]).toEqual(['/logo.png']);
    ydoc.transact(() => assets.set(path('/notes.md'), new Uint8Array([1])), 'server');
    expect(project.content(path('/notes.md'))).toEqual(new Uint8Array([1]));
  });

  it('does not load an upload again once the server committed it (bytes → sha)', async () => {
    const a = client();
    a.project.apply({ kind: 'create', path: path('/up.png'), content: new Uint8Array([7]) });
    a.ydoc.transact(() => a.assets.set(path('/up.png'), 'sha-up'), 'server');
    await settle();
    expect(a.load).not.toHaveBeenCalled();
    expect(a.project.content(path('/up.png'))).toEqual(new Uint8Array([7]));
  });

  it('replaces a file whose repository version changed upstream', async () => {
    const a = client();
    a.ydoc.transact(() => a.assets.set(path('/logo.png'), 'sha-1'), 'server');
    await settle();
    a.load.mockResolvedValueOnce(new Uint8Array([9]));
    a.ydoc.transact(() => a.assets.set(path('/logo.png'), 'sha-2'), 'server');
    await settle();
    expect(a.project.content(path('/logo.png'))).toEqual(new Uint8Array([9]));
  });
});
