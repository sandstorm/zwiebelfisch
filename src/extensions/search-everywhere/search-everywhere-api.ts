// What the search-everywhere extension offers other extensions. See searchEverywhere in search-everywhere.ts.
import type { CancellationToken } from '../../core/cancellation/cancellation';
import type { Disposable } from '../../core/disposable/disposable';
import { extensionId } from '../../hosts/extension-host/extension-host';
import type { QuickPickItem } from '../../hosts/window/window';

export const SEARCH_EVERYWHERE = extensionId<SearchEverywhereApi>('search-everywhere');

export interface SearchEverywhereApi {
  /**
   * Adds what `provider` finds to search everywhere until disposed: a group of results under `provider.label`. Throws
   * when a provider with the same `id` is registered.
   */
  registerProvider(provider: SearchProvider): Disposable;
}

/**
 * One kind of thing search everywhere finds (files, headings, commands, …), shown as a group of its own (VS Code's
 * quick access providers, in one list as JetBrains' "Search Everywhere").
 */
export interface SearchProvider {
  /** `<extension>.<name>`, unique. */
  readonly id: string;
  /** The group's heading ("Headings"), and its name in the prefix hint. */
  readonly label: string;
  /**
   * Typed first, narrows the search to the providers with this prefix (`#`), and they show more results. Without:
   * only in the search over everything.
   */
  readonly prefix?: string;
  /** The group's place (lower first; default 100; equal: by `id`). */
  readonly order?: number;
  /**
   * The items for `query` (the text after the prefix, trimmed; '' at first), asked again whenever it changes. Items
   * without `highlights` are matched by the search (fuzzily, against the label, else the description): return every
   * candidate. Items with `highlights` were matched by the provider and are shown as they are, in its order (text
   * search). May be async: check `token` between steps and stop once it is cancelled (the user typed on, or closed
   * the search).
   */
  provideItems(query: string, token: CancellationToken): readonly SearchItem[] | Promise<readonly SearchItem[]>;
}

/**
 * A result of search everywhere: what it shows (as a quick pick item; with `highlights` the provider matched the
 * query itself: the item is shown as given, not matched again) and what picking it does.
 */
export interface SearchItem extends QuickPickItem {
  /**
   * Opens, runs or applies what the item stands for. Called once the search is closed and the focus is back where it
   * was, still within the user's key press or click (a file picker may open).
   */
  accept(): void | Promise<unknown>;
}
