import { Disposable } from '../disposable/disposable';
import { perf } from '../perf/perf';

/**
 * One event: the owner keeps the emitter and calls `fire`, everyone else gets `event` to subscribe with.
 * Listeners run in the order they subscribed; one that unsubscribes while the event fires is not called anymore.
 * An event with a `name` has each listener's time measured under who subscribed it (`perf`).
 */
export class EventEmitter<T> {
  readonly #listeners = new Set<(value: T) => void>();

  constructor(private readonly name?: string) {}

  readonly event: Event<T> = (listener) => {
    // a wrapper per subscription: the same function may subscribe twice and unsubscribe once
    const { owner } = perf;
    const { name } = this;
    const run = name ? (value: T) => perf.span(`listener.${owner}.${name}`, () => listener(value)) : listener;
    const entry = (value: T) => perf.owned(owner, () => run(value));
    this.#listeners.add(entry);
    return new Disposable(() => this.#listeners.delete(entry));
  };

  fire(value: T): void {
    for (const listener of [...this.#listeners]) if (this.#listeners.has(listener)) listener(value);
  }

  /** Whether anyone listens. */
  get hasListeners(): boolean {
    return this.#listeners.size > 0;
  }

  dispose(): void {
    this.#listeners.clear();
  }
}

/** Subscribes `listener`; disposing the result unsubscribes it. */
export type Event<T> = (listener: (value: T) => void) => Disposable;
