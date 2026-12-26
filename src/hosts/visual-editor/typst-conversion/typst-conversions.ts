// See typst-conversion.ts.
import type { Node, NodeType, Schema } from '@tiptap/pm/model';
import type { TypstNodeName } from '../../../core/typst-syntax/typst-syntax';
import type { Event } from '../../../core/event-emitter/event-emitter';
import type { DocumentNodeSpec, TypstMarkSpec, TypstParseRules } from './typst-conversion';
import type { Printed } from './serializer';
import { UnchangedNodes } from './unchanged-nodes';

/**
 * The specs of a schema, merged by name, and the tables the framework derives from them: which syntax and calls
 * become what (their parse rules), and how edited nodes are written (their Typst).
 */
export class TypstConversions {
  private readonly nodes = new Map<string, DocumentNodeSpec>();
  private readonly marks = new Map<string, TypstMarkSpec>();
  private readonly syntaxNodes = new Map<string, SyntaxNodeRule[]>();
  private readonly calls = new Map<string, CallRule[]>();
  private readonly onDidChanges: Event<void>[] = [];
  /** Attributes a fresh parse may change in place; ignored when documents are compared. */
  readonly anchors = new Set(['src', 'sep', 'lead', 'trail', 'label']);
  /** The nodes of this schema's documents unchanged since parsed. */
  readonly unchanged = new UnchangedNodes();
  /** The printed form of this schema's documents, by document; dropped when `unchanged` changes for a document's nodes. */
  readonly printed = new WeakMap<Node, Printed>();

  constructor(nodes: readonly DocumentNodeSpec[], marks: readonly TypstMarkSpec[]) {
    for (const spec of nodes) this.addNode(spec);
    for (const spec of marks) this.marks.set(spec.name, { ...this.marks.get(spec.name), ...spec });
    for (const { typst } of [...nodes, ...marks]) {
      this.addRules(typst?.parseTypst ?? {});
      if (typst?.onDidChange) this.onDidChanges.push(typst.onDidChange);
    }
  }

  /** Merges `spec` into the node spec of the same name; its anchors join `anchors`. */
  private addNode(spec: DocumentNodeSpec): void {
    const merged = this.nodes.get(spec.name);
    this.nodes.set(spec.name, { ...merged, ...spec, typst: { ...merged?.typst, ...spec.typst } });
    for (const anchor of spec.typst?.anchors ?? []) this.anchors.add(anchor);
  }

  /** Adds a spec's parse rules to the tables of syntax nodes and calls. */
  private addRules(rules: TypstParseRules): void {
    const add = <T>(map: Map<string, T[]>, key: string, value: T) => map.set(key, [...(map.get(key) ?? []), value]);
    for (const [name, rule] of Object.entries(rules.syntaxNodes ?? {})) add(this.syntaxNodes, name, rule);
    for (const [name, rule] of Object.entries(rules.calls ?? {})) add(this.calls, name, rule);
  }

  /** The grammar `attach` gave `schema`. */
  static of(schema: Schema): TypstConversions {
    const grammar = schema.cached.typstGrammar as TypstConversions | undefined;
    if (!grammar) throw new Error('No Typst grammar attached to this schema (see attachGrammar)');
    return grammar;
  }

  /** Makes `grammar` the one the parser and the serializer use for documents of `schema`. */
  static attach(schema: Schema, grammar: TypstConversions): void {
    schema.cached.typstGrammar = grammar;
  }

  node(type: NodeType): DocumentNodeSpec | undefined {
    return this.nodes.get(type.name);
  }

  /** Whether nodes of `type` are blocks of their own even without blank lines around them (see `standsAlone` in `TypstParseRules`). */
  standsAlone(type: NodeType): boolean {
    return Object.values(this.node(type)?.typst?.parseTypst?.syntaxNodes ?? {}).some((rule) => rule.standsAlone);
  }

  mark(name: string): TypstMarkSpec | undefined {
    return this.marks.get(name);
  }

  /** The rules of syntax node `name`, in the specs' order. */
  syntaxNode(name: string): readonly SyntaxNodeRule[] {
    return this.syntaxNodes.get(name) ?? [];
  }

  /** The rules of calls to `name` that have `role`: those naming it, else those taking any call (`*`). */
  call<K extends keyof CallRule>(name: string, role: K): readonly CallRule[] {
    const named = (this.calls.get(name) ?? []).filter((rule) => rule[role]);
    return named.length > 0 ? named : (this.calls.get('*') ?? []).filter((rule) => rule[role]);
  }

  /** The specs' events firing when what they read changed (see `TypstNodeConversion.onDidChange`). */
  changing(): readonly Event<void>[] {
    return this.onDidChanges;
  }
}

type SyntaxNodeRule = NonNullable<NonNullable<TypstParseRules['syntaxNodes']>[TypstNodeName]>;
type CallRule = NonNullable<TypstParseRules['calls']>[string];
