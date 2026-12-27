// The grounds of blocks and the fills and lines of tables on the Visual editor's nodes. See styledText in
// styled-text.ts.
import type { Node } from '@tiptap/pm/model';
import { TableMap } from '@tiptap/pm/tables';
import { Decoration } from '@tiptap/pm/view';
import type { TextGround } from '../../../core/typst-engine/typst-engine';
import { areaCss, areaKey, cellsCss, type Cell } from '../model/grounds';

/** A textblock at `pos`, what its text stands on, its font size (pt), and the space (pt) below the area it is the last on. */
export interface TextOnGround {
  readonly pos: number;
  readonly ground: TextGround | null;
  readonly size: number;
  readonly below: number | null;
}

/**
 * Draws each area on the outermost node that holds all the texts on it and no other (the block of a style, a heading by
 * itself), and the fills, lines and column widths of tables on their cells. `texts`: those of `doc`, in its order; `size`:
 * the font size (pt) of the text as a whole.
 */
export function groundDecorations(doc: Node, texts: readonly TextOnGround[], size: number): Decoration[] {
  const onArea = new Map<string, number>();
  for (const { ground } of texts) onArea.set(areaKey(ground), (onArea.get(areaKey(ground)) ?? 0) + 1);
  const decorations: Decoration[] = [];
  const add = (pos: number, node: Node, style: string, className = '') => {
    if (style) decorations.push(Decoration.node(pos, pos + node.nodeSize, { style, class: className }, { style }));
  };
  doc.descendants((node, pos) => {
    if (node.type.spec.tableRole === 'table') {
      drawTable({ node, pos, size }, within(texts, pos, node), add);
      return false;
    }
    // an empty paragraph stands on nothing: it belongs to those around it
    const inside = within(texts, pos, node).filter(({ ground }) => ground);
    const [first] = inside;
    if (!first?.ground?.area) return !node.isTextblock;
    const key = areaKey(first.ground);
    if (inside.some(({ ground }) => areaKey(ground) !== key)) return true;
    // its other texts are elsewhere: only a text itself can show a part of the area
    if (!node.isTextblock && onArea.get(key) !== inside.length) return true;
    add(pos, node, areaCss(inside.map(({ ground }) => ground!), first.size, inside[inside.length - 1].below), 'zwf-document-styles__ground');
    return false;
  });
  return decorations;
}

function drawTable({ node: table, pos, size }: { node: Node; pos: number; size: number }, texts: readonly TextOnGround[], add: (pos: number, node: Node, style: string) => void): void {
  const map = TableMap.get(table);
  const cells: { pos: number; node: Node; cell: Cell }[] = [];
  for (const offset of new Set(map.map)) {
    const node = table.nodeAt(offset)!;
    const at = pos + 1 + offset;
    const { left, top, right, bottom } = map.findCell(offset);
    cells.push({ pos: at, node, cell: { left, top, right, bottom, ground: within(texts, at, node).find(({ ground }) => ground)?.ground ?? null } });
  }
  const css = cellsCss(cells.map(({ cell }) => cell), size);
  cells.forEach((cell, i) => add(cell.pos, cell.node, css[i]));
}

/** Those of `texts` (by position) in `node` at `pos`. */
function within(texts: readonly TextOnGround[], pos: number, node: Node): readonly TextOnGround[] {
  return texts.slice(firstFrom(texts, pos), firstFrom(texts, pos + node.nodeSize));
}

/** The index of the first of `texts` at `pos` or after. */
function firstFrom(texts: readonly TextOnGround[], pos: number): number {
  let [low, high] = [0, texts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (texts[middle].pos < pos) low = middle + 1;
    else high = middle;
  }
  return low;
}
