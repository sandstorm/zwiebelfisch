// See Extension in extension-host.ts.
import { Disposable } from '../../core/disposable/disposable';
import { perf } from '../../core/perf/perf';
import type { ActivatedExtension, Extension, ExtensionContext, ExtensionContributions, ExtensionHostOptions, ExtensionId, Memento } from './extension-host';

/**
 * Runs a list of extensions: declares what each one `contributes` (settings, languages, keys, commands) to the hosts,
 * then activates each once, in list order, with its own `subscriptions` and storage (`globalState`, `workspaceState`,
 * scoped by its id). One that another looks up (`getExtension`) is activated right then, before its turn.
 *
 * `dispose` disposes the extensions in the reverse of the order their activation ended, each one's subscriptions in
 * reverse order, so whatever may depend on what came before goes first: an extension before those it looked up.
 */
export class ExtensionHost {
  readonly #subscriptions: { dispose(): unknown }[][] = [];
  /** The extensions of the widget by id, once their contributions are declared. */
  readonly #extensions = new Map<string, Extension>();
  readonly #activated = new Map<string, ActivatedExtension<unknown>>();
  /** The ids of the extensions whose `activate` runs now, each looked up by the one before it. */
  readonly #activating: string[] = [];

  constructor(private readonly options: ExtensionHostOptions) {}

  /**
   * Declares the contributions of `extensions`, then activates them (in order). Once. An id listed twice is an error;
   * values set for settings no one declares are reported (console) and ignored.
   */
  activate(extensions: readonly Extension[]): void {
    for (const extension of extensions) {
      if (this.#extensions.has(extension.id)) throw new Error(`Extension ${extension.id} is in the list twice`);
      this.#extensions.set(extension.id, extension);
      this.#declare(extension.contributes ?? {});
    }
    this.options.workspace.check();
    for (const extension of extensions) if (!this.#activated.has(extension.id)) this.#activate(extension);
  }

  dispose(): void {
    for (const subscriptions of this.#subscriptions.splice(0).reverse()) Disposable.from(...subscriptions).dispose();
  }

  #activate(extension: Extension): ActivatedExtension<unknown> {
    const { id } = extension;
    const subscriptions: { dispose(): unknown }[] = [];
    this.#activating.push(id);
    try {
      const activated = { id, exports: perf.owned(id, () => extension.activate(this.#context(id, subscriptions))) };
      this.#activated.set(id, activated);
      return activated;
    } finally {
      this.#activating.pop();
      this.#subscriptions.push(subscriptions);
    }
  }

  /** The extension `id` for the extension `asking` (`Extensions.getExtension`). */
  #lookUp<Api>(asking: string, id: ExtensionId<Api>): ActivatedExtension<Api> | undefined {
    if (!this.#activating.includes(asking)) {
      throw new Error(`Extension ${asking} looks up ${id} after its activation: call getExtension in activate and keep what it gives`);
    }
    if (this.#activating.includes(id)) throw new Error(`Extensions need each other: ${[...this.#activating.slice(this.#activating.indexOf(id)), id].join(' → ')}`);
    const extension = this.#extensions.get(id);
    // the id says what the extension's `activate` returns
    return extension && ((this.#activated.get(id) ?? this.#activate(extension)) as ActivatedExtension<Api>);
  }

  #declare({ configuration, languages, keybindings, commands }: ExtensionContributions): void {
    this.options.workspace.declare(configuration?.properties ?? {});
    this.options.languages.declare(languages ?? []);
    this.options.commands.declareKeybindings(keybindings);
    this.options.commands.declareCommands(commands);
    this.options.window.declareCommands(commands);
  }

  #context(id: string, subscriptions: ExtensionContext['subscriptions']): ExtensionContext {
    const { project, window } = this.options;
    return {
      ...this.options,
      subscriptions,
      extensions: { getExtension: (other) => this.#lookUp(id, other) },
      globalState: StorageMemento.of(window.ownerDocument, 'localStorage', `zwf:global:${id}:`),
      workspaceState: StorageMemento.of(window.ownerDocument, 'sessionStorage', `zwf:${project.main}:${id}:`),
    };
  }
}

/**
 * Values as JSON in `storage` under `prefix` + key (VS Code's Memento): the extensions' `globalState` (localStorage)
 * and `workspaceState` (sessionStorage), each scoped by the extension's id, and the window layout's sizes and panels.
 * Without storage (blocked, full, no window) `get` gives the default and `update` keeps nothing; neither fails.
 */
export class StorageMemento implements Memento {
  constructor(
    private readonly storage: () => Storage | null,
    private readonly prefix: string,
  ) {}

  /** The memento of `doc`'s window's `kind` storage under `prefix` (no window or no access: none). */
  static of(doc: Document, kind: 'localStorage' | 'sessionStorage', prefix: string): StorageMemento {
    return new StorageMemento(() => {
      try {
        return doc.defaultView?.[kind] ?? null;
      } catch {
        return null;
      }
    }, prefix);
  }

  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  get<T>(key: string, defaultValue?: T): T | undefined {
    try {
      const text = this.storage()?.getItem(this.prefix + key);
      return text == null ? defaultValue : (JSON.parse(text) as T);
    } catch {
      return defaultValue;
    }
  }

  update(key: string, value: unknown): Promise<void> {
    try {
      const storage = this.storage();
      if (value === undefined) storage?.removeItem(this.prefix + key);
      else storage?.setItem(this.prefix + key, JSON.stringify(value));
    } catch {
      // storage full or blocked: the value lasts as long as whoever holds it
    }
    return Promise.resolve();
  }
}
