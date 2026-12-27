// The Visual editor's text in the document's styles. See documentStyles in ../document-styles.ts.
import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { Disposable } from '../../../core/disposable/disposable';
import type { Event } from '../../../core/event-emitter/event-emitter';
import { SourceOffset, SourceRange } from '../../../core/typst-document/typst-document';
import type { TextGround, TextStyle } from '../../../core/typst-engine/typst-engine';
import { posToSource } from '../../../hosts/visual-editor/typst-conversion/typst-conversion';
import { documentLooks, type Looks, type TextBlock } from '../model/looks';
import { groundDecorations } from './drawn-grounds';

/**
 * Shows every textblock but code as `source` says the document sets it, and what stands behind it on the block or table
 * cell around: asked again whenever that may have changed, and
 * drawn anew only where it did. The text and its Typst stay as they are.
 *
 * Between two compiles the styles follow the edits; a block just made looks as the last one of its kind.
 */
export function styledText(source: StyleSource): Extension {
  return Extension.create({
    name: 'documentStyles',
    addProseMirrorPlugins: () => [
      new Plugin<Styled | null>({
        key,
        state: { init: () => null, apply: (tr, styled) => applyTransaction(tr, styled) },
        props: {
          decorations: (state) => key.getState(state)?.decorations ?? DecorationSet.empty,
          attributes: (state) => rootAttributes(state),
        },
        view: (view) => new StyleUpdates(view, source),
      }),
    ],
  });
}

/** Where the styles of one editor's document come from. */
export interface StyleSource {
  /** Whether the text is shown in the document's styles; off: in the editor's own. */
  shown(): boolean;
  /** How the text of each of `ranges` is set and what it stands on; null when that is not known now (edited since). */
  styles(ranges: readonly SourceRange[]): Promise<{ readonly styles: readonly (TextStyle | null)[]; readonly grounds: readonly (TextGround | null)[] } | null>;
  /** The styles may have changed, or `shown` did. */
  readonly onDidChange: Event<void>;
}

/** What the plugin knows: the looks drawn. */
interface Styled {
  readonly looks: Looks;
  readonly decorations: DecorationSet;
}

const key = new PluginKey<Styled | null>('documentStyles');

/** Asks for the styles and puts them into the editor, for as long as its view lives. */
class StyleUpdates {
  readonly #subscription: Disposable;
  /** Of the latest request: the answers of earlier ones do not count. */
  #request = 0;

  constructor(
    private readonly view: EditorView,
    private readonly source: StyleSource,
  ) {
    this.#subscription = Disposable.from(source.onDidChange(() => void this.#update()));
    void this.#update();
  }

  destroy(): void {
    this.#request++;
    this.#subscription.dispose();
  }

  async #update(): Promise<void> {
    const request = ++this.#request;
    if (!this.source.shown()) {
      this.#show(null);
      return;
    }
    // the view is still being made when its plugins' views are: its document comes after
    await Promise.resolve();
    if (request !== this.#request) return;
    const { doc } = this.view.state;
    const blocks = textBlocks(doc);
    const measured = await this.source.styles(blocks.map(({ range }) => range));
    // edited meanwhile: the compile of the edit asks again
    if (request !== this.#request || !measured || this.view.state.doc !== doc) return;
    const { styles, grounds } = measured;
    const looks = documentLooks(blocks, styles, grounds);
    if (!looks) {
      this.#show(null);
      return;
    }
    const texts = blocks.map(({ pos }, i) => ({ pos, ground: grounds[i], size: styles[i]?.size ?? 10, below: looks.below[i] }));
    this.#show({ looks, decorations: DecorationSet.create(doc, [...blocks.map((block, i) => decoration(block, looks.blocks[i])), ...groundDecorations(doc, texts, looks.size)]) });
  }

  #show(styled: Styled | null): void {
    const shown = key.getState(this.view.state) ?? null;
    if (shown === styled || (shown && styled && sameLooks(shown, styled))) return;
    this.view.dispatch(this.view.state.tr.setMeta(key, { styled }));
  }
}

function applyTransaction(tr: Transaction, styled: Styled | null): Styled | null {
  const set = tr.getMeta(key) as { styled: Styled | null } | undefined;
  if (set) return set.styled;
  return styled && tr.docChanged ? { ...styled, decorations: restyle(styled, tr) } : styled;
}

/** The decorations after the edit `tr`: moved along, and those of blocks it made or turned into another kind by kind. */
function restyle({ looks, decorations }: Styled, tr: Transaction): DecorationSet {
  const { doc } = tr;
  const touched = new Map<number, Block>();
  tr.mapping.maps.forEach((map, index) => {
    const after = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, start, end) => {
      const from = Math.max(0, after.map(start, -1) - 1);
      const to = Math.min(doc.content.size, after.map(end, 1) + 1);
      doc.nodesBetween(from, to, (node, pos, parent) => {
        if (isStyled(node)) touched.set(pos, { pos, node, kind: kindOf(node, parent) });
        return !node.isTextblock;
      });
    });
  });
  let mapped = decorations.map(tr.mapping, doc);
  for (const block of touched.values()) {
    const found = mapped.find(block.pos, block.pos + block.node.nodeSize, (spec) => spec.kind !== undefined).filter(({ from }) => from === block.pos);
    if (found.length === 1 && found[0].spec.kind === block.kind) continue;
    mapped = mapped.remove(found).add(doc, [decoration(block, looks.kinds.get(block.kind) ?? '')]);
  }
  return mapped;
}

function decoration({ pos, node, kind }: Block, style: string): Decoration {
  return Decoration.node(pos, pos + node.nodeSize, { style }, { kind, style });
}

function rootAttributes(state: EditorState): Record<string, string> {
  const styled = key.getState(state);
  return styled ? { class: 'zwf-document-styles', style: styled.looks.root } : {};
}

/** Whether both draw the same: then there is nothing to do, as after most compiles. */
function sameLooks(a: Styled, b: Styled): boolean {
  if (a.looks.root !== b.looks.root) return false;
  const [drawn, next] = [a.decorations.find(), b.decorations.find()];
  return drawn.length === next.length && drawn.every(({ from, to, spec }, i) => from === next[i].from && to === next[i].to && spec.kind === next[i].spec.kind && spec.style === next[i].spec.style);
}

/** A textblock and where it is. */
interface Block {
  readonly pos: number;
  readonly node: Node;
  readonly kind: string;
}

/** The textblocks of `doc` with their source ranges, which ascend and do not overlap (a caption written before its figure's body gets none). */
function textBlocks(doc: Node): (Block & TextBlock & { readonly range: SourceRange })[] {
  const blocks: (Block & TextBlock & { readonly range: SourceRange })[] = [];
  // whether something else than text was drawn since the last textblock
  let boxBetween = true;
  let tableEnd = 0;
  let sourceEnd = 0;
  doc.descendants((node, pos, parent) => {
    if (node.type.spec.tableRole === 'table') tableEnd = pos + node.nodeSize;
    if (isStyled(node)) {
      const inTable = pos < tableEnd;
      const from = Math.max(sourceEnd, posToSource(doc, pos + 1));
      sourceEnd = Math.max(from, node.content.size > 0 ? posToSource(doc, pos + node.nodeSize - 1, -1) : from);
      const range = SourceRange.of({ from: SourceOffset.of(from), to: SourceOffset.of(sourceEnd) });
      blocks.push({ pos, node, kind: kindOf(node, parent), follows: !boxBetween && !inTable, length: node.content.size, range });
      boxBetween = inTable;
    } else if (node.isTextblock || (node.isAtom && node.isBlock)) {
      boxBetween = true;
    }
    return !node.isTextblock;
  });
  return blocks;
}

/** Code keeps the editor's look: it has colors and a frame of its own. */
function isStyled(node: Node): boolean {
  return node.isTextblock && !node.type.spec.code;
}

/** E.g. `doc/heading1`, `listItem/paragraph`. */
function kindOf(node: Node, parent: Node | null): string {
  return `${parent?.type.name ?? ''}/${node.type.name}${node.attrs.level ?? ''}`;
}
