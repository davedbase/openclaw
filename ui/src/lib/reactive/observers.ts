/// <reference lib="es2024.collection" />

import { createEffect, createMemo, createSignal, onSettled } from "solid-js";

type ObserverTargets = readonly Element[];

type NativeObserver = {
  observe(target: Element): void;
  unobserve(target: Element): void;
  disconnect(): void;
};

/** One native delivery retains each subscriber's entry batch and independent lifetime. */
function observerPool<E extends { target: Element }, O extends NativeObserver>(
  create: (deliver: (entries: E[], observer: O) => void) => O,
  empty: () => void,
) {
  type Subscription = { callback: (entries: E[], observer: O) => void; active: boolean };
  const targets = new Map<Element, Set<Subscription>>();
  const latest = new Map<Element, E>();
  let deliveredObserver: O | undefined;
  const observer = create((entries, native) => {
    deliveredObserver = native;
    const deliveries = new Map<Subscription, E[]>();
    for (const entry of entries) {
      if (targets.has(entry.target)) {
        latest.set(entry.target, entry);
      }
      for (const subscription of targets.get(entry.target) ?? []) {
        const batch = deliveries.get(subscription);
        if (batch) {
          batch.push(entry);
        } else {
          deliveries.set(subscription, [entry]);
        }
      }
    }
    for (const [subscription, batch] of deliveries) {
      if (subscription.active) {
        try {
          subscription.callback(batch, native);
        } catch (error) {
          // Separate native observers isolate callback failures from other consumers.
          reportError(error);
        }
      }
    }
  });
  return (elements: ObserverTargets, callback: Subscription["callback"]) => {
    const subscription = { callback, active: true };
    for (const element of elements) {
      let subscriptions = targets.get(element);
      if (!subscriptions) {
        subscriptions = new Set();
        targets.set(element, subscriptions);
        observer.observe(element);
      }
      subscriptions.add(subscription);
    }
    // Native observers report initial state once per target. A later subscriber
    // also needs that state, without resetting the other subscribers' observation.
    const initial = elements.flatMap((element) => latest.get(element) ?? []);
    if (initial.length) {
      queueMicrotask(() => {
        const entries = initial.filter((entry) => latest.get(entry.target) === entry);
        if (subscription.active && entries.length && deliveredObserver) {
          callback(entries, deliveredObserver);
        }
      });
    }
    return () => {
      if (!subscription.active) {
        return;
      }
      subscription.active = false;
      for (const element of elements) {
        const subscriptions = targets.get(element);
        subscriptions?.delete(subscription);
        if (subscriptions?.size === 0) {
          observer.unobserve(element);
          targets.delete(element);
          latest.delete(element);
        }
      }
      if (targets.size === 0) {
        observer.disconnect();
        empty();
      }
    };
  };
}

// A shared pool can outlive the subscriber that created it. Drop its individual
// release closures too: each captures the callback and the observed elements.
function releaseObservers(releases: (() => void)[]): void {
  for (const release of releases) {
    release();
  }
  releases.length = 0;
}

type ResizePool = ReturnType<typeof observerPool<ResizeObserverEntry, ResizeObserver>>;
type IntersectionPool = ReturnType<
  typeof observerPool<IntersectionObserverEntry, IntersectionObserver>
>;
const resizePools = new WeakMap<Document, Map<ResizeObserverBoxOptions, ResizePool>>();
const intersectionPools = new WeakMap<
  Document,
  Map<Element | Document | null, Map<string, IntersectionPool>>
>();

export function observeResize(
  elements: ObserverTargets,
  callback: ResizeObserverCallback,
  options?: ResizeObserverOptions,
) {
  const releases: (() => void)[] = [];
  const documents = Map.groupBy(elements, (element) => element.ownerDocument);
  for (const [document, targets] of documents) {
    let pools = resizePools.get(document);
    if (!pools) {
      pools = new Map();
      resizePools.set(document, pools);
    }
    const box = options?.box ?? "content-box";
    let pool = pools.get(box);
    if (!pool) {
      pool = observerPool<ResizeObserverEntry, ResizeObserver>(
        (deliver) => {
          const observer = new ResizeObserver(deliver);
          return {
            observe: (element) => observer.observe(element, { box }),
            unobserve: (element) => observer.unobserve(element),
            disconnect: () => observer.disconnect(),
          };
        },
        () => pools.delete(box),
      );
      pools.set(box, pool);
    }
    releases.push(pool(targets, callback));
  }
  return () => releaseObservers(releases);
}

export function observeIntersection(
  elements: ObserverTargets,
  callback: IntersectionObserverCallback,
  options: IntersectionObserverInit = {},
) {
  const releases: (() => void)[] = [];
  for (const [document, targets] of Map.groupBy(elements, (element) => element.ownerDocument)) {
    let roots = intersectionPools.get(document);
    if (!roots) {
      roots = new Map();
      intersectionPools.set(document, roots);
    }
    const root = options.root ?? null;
    let pools = roots.get(root);
    if (!pools) {
      pools = new Map();
      roots.set(root, pools);
    }
    const key = JSON.stringify({ ...options, root: undefined });
    let pool = pools.get(key);
    if (!pool) {
      pool = observerPool<IntersectionObserverEntry, IntersectionObserver>(
        (deliver) => new IntersectionObserver(deliver, options),
        () => {
          pools.delete(key);
          if (pools.size === 0) {
            roots.delete(root);
          }
        },
      );
      pools.set(key, pool);
    }
    releases.push(pool(targets, callback));
  }
  return () => releaseObservers(releases);
}

/**
 * Effect compute runs during setup, before refs attach. Wrap observer targets that read
 * plain refs or DOM ancestry so the first read happens after the owner settles.
 */
export function createSettledTargets<T extends Element>(
  targets: () => readonly (T | null | undefined)[],
): () => T[] {
  const [mounted, setMounted] = createSignal(false);
  onSettled(() => {
    setMounted(true);
  });
  return createMemo(() =>
    mounted() ? targets().filter((target): target is T => Boolean(target)) : [],
  );
}

/**
 * Hold one pooled subscription (`observeResize` or `observeIntersection`) for the settled
 * targets; a target change replaces it and owner disposal releases it. Upstream
 * `createResizeObserver` drops same-size entries and delivers per element, and the
 * upstream intersection primitives take no reactive targets with a callback.
 */
export function createPooledObserver<C, O>(
  targets: () => readonly (Element | null | undefined)[],
  observe: (elements: ObserverTargets, callback: C, options?: O) => () => void,
  callback: C,
  options?: O,
): void {
  createEffect(createSettledTargets(targets), (current) =>
    current.length ? observe(current, callback, options) : undefined,
  );
}
