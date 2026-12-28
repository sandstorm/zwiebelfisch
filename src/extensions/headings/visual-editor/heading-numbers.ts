// Heading numbers in the Visual editor: each heading's number in front of its text. See headings in ../headings.ts.
import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Disposable } from '../../../core/disposable/disposable';
import type { Event } from '../../../core/event-emitter/event-emitter';
import type { HeadingNumber } from '../../../core/typst-engine/typst-engine';
import { posToSource } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';

/**
 * Shows each heading's number as `source` says Typst numbers it, in front of the text: a node decoration
 * (`data-heading-number`, drawn by CSS), so it is not part of the editable content.
 *
 * Asked for again after every compile. Until then the numbers stay with their headings, and a new heading has none.
 */
export function headingNumbers(source: NumberSource): Extension {
  return Extension.create({
    name: 'typstHeadingNumbers',
    addProseMirrorPlugins: () => [
      new Plugin<Shown>({
        key,
        state: { init: () => NONE, apply: applyTransaction },
        props: { decorations: (state) => key.getState(state)?.decorations },
        view: (view) => new NumberUpdates(view, source),
      }),
    ],
  });
}

/** Where the numbers of one editor's headings come from. */
export interface NumberSource {
  /** The numbers of the document's headings; null when they are not known now (edited since, or it has errors). */
  numbers(): Promise<readonly HeadingNumber[] | null>;
  /** The numbers may have changed. */
  readonly onDidChange: Event<void>;
}

/** The numbers by the position of their heading, and how they are drawn. */
interface Shown {
  readonly numbers: Numbers;
  readonly decorations: DecorationSet;
}

type Numbers = ReadonlyMap<number, string>;

const NONE: Shown = { numbers: new Map(), decorations: DecorationSet.empty };

const key = new PluginKey<Shown>('typstHeadingNumbers');

/** Asks for the numbers and puts them into the editor, for as long as its view lives. */
class NumberUpdates {
  readonly #subscription: Disposable;
  /** Of the latest request: the answers of earlier ones do not count. */
  #request = 0;

  constructor(
    private readonly view: EditorView,
    private readonly source: NumberSource,
  ) {
    this.#subscription = source.onDidChange(() => void this.#update());
    void this.#update();
  }

  destroy(): void {
    this.#request++;
    this.#subscription.dispose();
  }

  async #update(): Promise<void> {
    const request = ++this.#request;
    // the view is still being made when its plugins' views are: its document comes after
    await Promise.resolve();
    if (request !== this.#request) return;
    const { doc } = this.view.state;
    const found = await this.source.numbers();
    // edited meanwhile: the compile of the edit asks again
    if (request !== this.#request || !found || this.view.state.doc !== doc) return;
    const numbers = numbersByPosition(doc, found);
    if (!sameNumbers(numbers, key.getState(this.view.state)!.numbers)) this.view.dispatch(this.view.state.tr.setMeta(key, numbers));
  }
}

function applyTransaction(tr: Transaction, shown: Shown): Shown {
  const numbers = tr.getMeta(key) as Numbers | undefined;
  if (numbers) return draw(tr.doc, numbers);
  if (!tr.docChanged || shown.numbers.size === 0) return shown;
  // where a heading was deleted, its number would fall on the one after it: that has its own, which comes later here
  return draw(tr.doc, new Map([...shown.numbers].map(([pos, number]) => [tr.mapping.map(pos), number])));
}

/** `numbers` drawn on the headings of `doc`; those whose heading is gone are dropped. */
function draw(doc: Node, numbers: Numbers): Shown {
  const kept = [...numbers].filter(([pos]) => doc.nodeAt(pos)?.type.name === 'heading');
  const decorations = kept.map(([pos, number]) =>
    Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { class: 'zwf-headings__numbered', 'data-heading-number': number }),
  );
  return { numbers: new Map(kept), decorations: DecorationSet.create(doc, decorations) };
}

/** Which heading of `doc` has which of the numbers `found` in its source (of several for one, as in a file included twice, the first). */
function numbersByPosition(doc: Node, found: readonly HeadingNumber[]): Numbers {
  const numbers = new Map<number, string>();
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const text = posToSource(doc, pos + 1);
      const own = found.find(({ from, to }) => from <= text && text <= to);
      if (own) numbers.set(pos, own.number);
    }
    return !node.isTextblock && !node.isAtom;
  });
  return numbers;
}

function sameNumbers(a: Numbers, b: Numbers): boolean {
  return a.size === b.size && [...a].every(([pos, number]) => b.get(pos) === number);
}
