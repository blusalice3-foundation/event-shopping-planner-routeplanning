import React, { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

const REVEAL_EVENT = "esp-reveal-viewport-content";
export const VIEWPORT_RETENTION_EVENT = "esp-viewport-retention-change";
const PRELOAD_MARGIN_PX = 500;
interface Subscription {
  visible: boolean;
  update(): void;
  resetHeight(): void;
}
interface ViewportRegistry {
  observer: IntersectionObserver;
  subscribers: Map<Element, Subscription>;
  visibility: WeakMap<Element, boolean>;
  listSizes: Map<HTMLElement, number>;
  sizeObserver?: ResizeObserver;
  requestedKeys: Map<string, number>;
  retainedLists: Map<HTMLElement, number>;
  initialOffsets: WeakMap<
    Element,
    {
      top?: number;
      offset: number;
      width?: number;
      anchor: HTMLElement;
      initialBatch: boolean;
    }
  >;
  printing: boolean;
  backwardTab: boolean;
  keyDown: (event: KeyboardEvent) => void;
  focusOut: () => void;
  beforePrint: () => void;
  afterPrint: () => void;
}
const registries = new WeakMap<Document, ViewportRegistry>();
// Height retention outlives observer subscriptions. Bound it across long sessions.
const heightCaches = new WeakMap<Document, Map<string, number>>();
const heightKey = (root: HTMLElement, rowKey: string, layoutKey: string) =>
  JSON.stringify([
    rowKey,
    root.closest<HTMLElement>("[data-list-renderer], [data-viewport-list]")
      ?.dataset.viewportWidth,
    layoutKey,
    root.ownerDocument.defaultView?.innerWidth,
    root.ownerDocument.defaultView?.visualViewport?.scale ?? 1,
    root.ownerDocument.defaultView?.devicePixelRatio ?? 1,
  ]);
const heightCache = (document: Document) => {
  let cache = heightCaches.get(document);
  if (!cache) heightCaches.set(document, (cache = new Map()));
  return cache;
};
function initiallyVisible(
  root: HTMLElement,
  registry: ViewportRegistry,
  height: number,
  measureVisibility = true,
): boolean | undefined {
  const parent =
    root.closest<HTMLElement>("[data-viewport-list]") ?? root.parentElement;
  if (!parent || !root.closest("[data-list-renderer], [data-viewport-list]"))
    return measureVisibility ? withinViewport(root) : undefined;
  let position = registry.initialOffsets.get(parent);
  if (
    position &&
    (!position.anchor.isConnected || !parent.contains(position.anchor))
  )
    position = undefined;
  if (!position) {
    const initial = {
      offset: 0,
      anchor: root,
      initialBatch: true,
    };
    position = initial;
    registry.initialOffsets.set(parent, initial);
    queueMicrotask(() => {
      initial.initialBatch = false;
    });
  } else if (!position.initialBatch) {
    // Insertions beside existing rows use their committed position, not the old list's end offset.
    return measureVisibility ? withinViewport(root) : undefined;
  }
  const offset = position.offset;
  position.offset += height;
  if (!measureVisibility) return undefined;
  // Forced rows still contribute offsets, but need no synchronous geometry.
  if (position.top === undefined) {
    const rect = parent.getBoundingClientRect();
    position.top = rect.top;
    position.width = rect.width;
  }
  const top = position.top + offset;
  const bottom =
    (root.ownerDocument.defaultView?.innerHeight ?? 0) + PRELOAD_MARGIN_PX;
  return (
    top + height >= -PRELOAD_MARGIN_PX && top <= bottom && withinViewport(root)
  );
}
const requestKey = (registry: ViewportRegistry, key: string) =>
  registry.requestedKeys.set(key, (registry.requestedKeys.get(key) ?? 0) + 1);
const releaseKey = (registry: ViewportRegistry, key: string) => {
  const remaining = (registry.requestedKeys.get(key) ?? 0) - 1;
  if (remaining > 0) registry.requestedKeys.set(key, remaining);
  else registry.requestedKeys.delete(key);
};
const withinViewport = (root: Element): boolean => {
  const rect = root.getBoundingClientRect();
  return (
    rect.height > 0 &&
    rect.bottom >= -PRELOAD_MARGIN_PX &&
    rect.top <=
      (root.ownerDocument.defaultView?.innerHeight ?? 0) + PRELOAD_MARGIN_PX
  );
};
/**
 * Whether a row counts as near once something else stops holding it active.
 *
 * The observer's last word stands: it reaches further than the measurement
 * where a browser adds `scrollMargin` to `rootMargin`, and it reports a row
 * only when its own verdict changes. Calling such a row far would leave it a
 * placeholder for good, since no report follows. The measurement covers a row
 * that has just come near and that the observer has not reported yet.
 */
const settledVisibility = (
  registry: ViewportRegistry,
  root: Element,
): boolean => registry.visibility.get(root) === true || withinViewport(root);
const getRegistry = (document: Document): ViewportRegistry => {
  const existing = registries.get(document);
  if (existing) return existing;
  const subscribers = new Map<Element, Subscription>();
  const observer = new IntersectionObserver(
    (entries) => {
      const updateEntries = () => {
        for (const entry of entries) {
          const subscription = subscribers.get(entry.target);
          if (!subscription) continue;
          subscription.visible = entry.isIntersecting;
          registry.visibility.set(entry.target, entry.isIntersecting);
          subscription.update();
        }
      };
      if (registry.retainedLists.size > 0) flushSync(updateEntries);
      else updateEntries();
    },
    // scrollMargin は、列の入れ物（編集モード）の中でも、見える範囲の外を同じ分だけ
    // 先に描くためのもの。対応していないブラウザーは無視し、行は入れ物の見える範囲へ
    // 入ったときに描かれる。
    {
      rootMargin: PRELOAD_MARGIN_PX + "px",
      scrollMargin: PRELOAD_MARGIN_PX + "px",
    } as IntersectionObserverInit,
  );
  const registry: ViewportRegistry = {
    observer,
    subscribers,
    visibility: new WeakMap(),
    listSizes: new Map(),
    requestedKeys: new Map(),
    retainedLists: new Map(),
    initialOffsets: new WeakMap(),
    printing: false,
    backwardTab: false,
    keyDown: (event) => {
      if (event.key === "Tab") registry.backwardTab = event.shiftKey;
    },
    focusOut: () =>
      queueMicrotask(() => {
        for (const [root, subscription] of subscribers) {
          if (
            !subscription.visible &&
            root.getAttribute("data-viewport-active") === "true"
          )
            subscription.update();
        }
      }),
    beforePrint: () => {
      registry.printing = true;
      flushSync(() => {
        for (const subscription of subscribers.values()) subscription.update();
      });
    },
    afterPrint: () => {
      registry.printing = false;
      for (const [root, subscription] of subscribers) {
        subscription.visible = settledVisibility(registry, root);
        subscription.update();
      }
    },
  };
  if (typeof ResizeObserver === "function")
    registry.sizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const list = entry.target as HTMLElement;
        if (entry.contentRect.width <= 0) continue;
        const width = String(entry.contentRect.width);
        if (list.dataset.viewportWidth === width) continue;
        list.dataset.viewportWidth = width;
        for (const [root, subscription] of subscribers)
          if (
            root.closest("[data-list-renderer], [data-viewport-list]") === list
          )
            subscription.resetHeight();
      }
    });
  document.addEventListener("keydown", registry.keyDown, true);
  document.addEventListener("focusout", registry.focusOut, true);
  document.defaultView?.addEventListener("beforeprint", registry.beforePrint);
  document.defaultView?.addEventListener("afterprint", registry.afterPrint);
  registries.set(document, registry);
  return registry;
};

const disposeRegistryIfUnused = (
  document: Document,
  registry: ViewportRegistry,
) => {
  if (registry.subscribers.size || registry.retainedLists.size) return;
  registry.observer.disconnect();
  registry.sizeObserver?.disconnect();
  document.removeEventListener("keydown", registry.keyDown, true);
  document.removeEventListener("focusout", registry.focusOut, true);
  document.defaultView?.removeEventListener(
    "beforeprint",
    registry.beforePrint,
  );
  document.defaultView?.removeEventListener("afterprint", registry.afterPrint);
  if (registries.get(document) === registry) registries.delete(document);
};

/** Hold only already activated controls and controls visited until this lease ends. */
export const retainActivatedViewportContent = (
  list: HTMLElement,
): (() => void) => {
  const registry = registries.get(list.ownerDocument);
  if (!registry) return () => {};
  registry.retainedLists.set(list, (registry.retainedLists.get(list) ?? 0) + 1);
  for (const [root, subscription] of registry.subscribers)
    if (list.contains(root)) subscription.update();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (registry.retainedLists.get(list) ?? 1) - 1;
    if (remaining > 0) registry.retainedLists.set(list, remaining);
    else registry.retainedLists.delete(list);
    for (const [root, subscription] of registry.subscribers)
      if (list.contains(root)) subscription.update();
    disposeRegistryIfUnused(list.ownerDocument, registry);
  };
};
/** Reveal deferred ancestors before scrolling; release the temporary pin afterwards. */
export const revealViewportContent = (element: HTMLElement): void => {
  const registry = registries.get(element.ownerDocument);
  if (!registry) return;
  const keys: string[] = [];
  let ancestor: HTMLElement | null = element;
  while (ancestor) {
    const key = ancestor.dataset.viewportRowKey ?? ancestor.dataset.rowKey;
    if (key) {
      requestKey(registry, key);
      keys.push(key);
    }
    ancestor = ancestor.parentElement;
  }
  element.dispatchEvent(new Event(REVEAL_EVENT, { bubbles: true }));
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      for (const key of keys) releaseKey(registry, key);
      for (const [root, subscription] of registry.subscribers) {
        if (keys.includes((root as HTMLElement).dataset.viewportRowKey ?? "")) {
          subscription.visible = settledVisibility(registry, root);
          subscription.update();
        }
      }
    }),
  );
};

export const findViewportRow = (
  root: ParentNode | null | undefined,
  key: string,
): HTMLElement | null => {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(key)
      : key.replace(/["\\]/g, "\\$&");
  return (
    root?.querySelector<HTMLElement>(`[data-row-key="${escaped}"]`) ?? null
  );
};
export const focusPendingViewportContent = (element: HTMLElement): void => {
  const document = element.ownerDocument;
  const key = element.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
  const backward = registries.get(document)?.backwardTab ?? false;
  const root =
    element.closest<HTMLElement>("[data-list-renderer]") ??
    document.documentElement;
  flushSync(() => revealViewportContent(element));
  const row = key ? findViewportRow(root, key) : null;
  const targets = [
    ...(row?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ) ?? []),
  ].filter((target) => !target.hasAttribute("data-viewport-focus-sentinel"));
  (backward ? targets[targets.length - 1] : targets[0])?.focus();
};
export interface ViewportContentProps {
  readonly rowKey: string;
  readonly defer?: boolean;
  readonly retain?: boolean;
  readonly estimatedHeight?: number;
  readonly layoutKey?: string;
  readonly placeholder: React.ReactNode;
  readonly render: () => React.ReactNode;
}
export const ViewportContent = ({
  rowKey,
  defer = true,
  retain = false,
  estimatedHeight = 220,
  layoutKey = "default",
  placeholder,
  render,
}: ViewportContentProps): React.ReactElement => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [activated, setActivated] = useState(
    !defer || retain || typeof IntersectionObserver !== "function",
  );
  const heightRef = useRef<number>();
  const [, setHeightRevision] = useState(0);
  const updateRef = useRef<() => void>();
  const initialVisibility = useRef<{
    registry?: ViewportRegistry;
    unknown: boolean;
  }>({ unknown: false });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (typeof IntersectionObserver !== "function") {
      setActivated(true);
      return;
    }
    const registry = getRegistry(root.ownerDocument);
    const list = root.closest<HTMLElement>(
      "[data-list-renderer], [data-viewport-list]",
    );
    if (list && !registry.listSizes.has(list)) {
      list.dataset.viewportWidth = String(list.getBoundingClientRect().width);
      registry.sizeObserver?.observe(list);
    }
    if (list)
      registry.listSizes.set(list, (registry.listSizes.get(list) ?? 0) + 1);
    const cachedHeight = heightCache(root.ownerDocument).get(
      heightKey(root, rowKey, layoutKey),
    );
    if (heightRef.current !== cachedHeight) {
      heightRef.current = cachedHeight;
      if (cachedHeight !== undefined)
        setHeightRevision((revision) => revision + 1);
    }
    const forcedActive = !defer || retain || registry.printing;
    let visible = registry.visibility.get(root);
    if (visible === undefined) {
      if (initialVisibility.current.unknown) {
        // A new registry needs the same offset bookkeeping; the same one must
        // not count this root twice during a forced-to-deferred transition.
        if (initialVisibility.current.registry !== registry)
          initiallyVisible(
            root,
            registry,
            cachedHeight ?? estimatedHeight,
            false,
          );
        if (!forcedActive) visible = withinViewport(root);
      } else {
        visible = initiallyVisible(
          root,
          registry,
          cachedHeight ?? estimatedHeight,
          !forcedActive,
        );
      }
    }
    initialVisibility.current.registry = registry;
    initialVisibility.current.unknown = visible === undefined;
    let retainedActive = false;
    const activate = () => {
      if (list && registry.retainedLists.has(list)) retainedActive = true;
      setActivated(true);
    };
    const subscription: Subscription = {
      resetHeight: () => {
        heightRef.current = heightCache(root.ownerDocument).get(
          heightKey(root, rowKey, layoutKey),
        );
        setHeightRevision((revision) => revision + 1);
      },
      // Unknown is local bookkeeping only; forced activation does not require it.
      visible: visible ?? false,
      update: () => {
        if (!list || !registry.retainedLists.has(list)) retainedActive = false;
        else if (root.dataset.viewportActive === "true") retainedActive = true;
        if (
          !defer ||
          retain ||
          registry.printing ||
          subscription.visible ||
          retainedActive
        ) {
          activate();
          return;
        }
        const pinned =
          root.contains(root.ownerDocument.activeElement) ||
          root.dataset.viewportRetain === "true" ||
          root.querySelector('[data-viewport-retain="true"]') !== null;
        if (pinned) {
          activate();
          return;
        }
        if (registry.requestedKeys.size === 0) {
          setActivated(false);
          return;
        }
        const requested =
          registry.requestedKeys.has(rowKey) ||
          [
            ...root.querySelectorAll<HTMLElement>("[data-viewport-row-key]"),
          ].some((child) =>
            registry.requestedKeys.has(child.dataset.viewportRowKey ?? ""),
          );
        if (requested) activate();
        else setActivated(false);
      },
    };
    if (visible !== undefined) registry.visibility.set(root, visible);
    updateRef.current = subscription.update;
    registry.subscribers.set(root, subscription);
    registry.observer.observe(root);
    root.addEventListener(REVEAL_EVENT, subscription.update);
    root.addEventListener(VIEWPORT_RETENTION_EVENT, subscription.update);
    subscription.update();
    return () => {
      root.removeEventListener(REVEAL_EVENT, subscription.update);
      root.removeEventListener(VIEWPORT_RETENTION_EVENT, subscription.update);
      registry.observer.unobserve(root);
      registry.subscribers.delete(root);
      if (list) {
        const count = (registry.listSizes.get(list) ?? 1) - 1;
        if (count > 0) registry.listSizes.set(list, count);
        else {
          registry.listSizes.delete(list);
          registry.sizeObserver?.unobserve(list);
        }
      }
      disposeRegistryIfUnused(root.ownerDocument, registry);
    };
  }, [defer, retain, rowKey, layoutKey, estimatedHeight]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !activated) return;
    const measure = (entries?: ResizeObserverEntry[]) => {
      const reportedHeight = entries?.[0]?.borderBoxSize?.[0]?.blockSize;
      const height =
        reportedHeight === undefined
          ? root.offsetHeight || root.getBoundingClientRect().height
          : Math.round(reportedHeight);
      if (height > 0) {
        heightRef.current = height;
        const cache = heightCache(root.ownerDocument);
        const key = heightKey(root, rowKey, layoutKey);
        cache.delete(key);
        cache.set(key, height);
        if (cache.size > 4096) cache.delete(cache.keys().next().value!);
      }
    };
    // ResizeObserver reports the committed border box before paint. Reading a new
    // row synchronously here forces layout during a grouped drop's commit.
    if (typeof ResizeObserver !== "function") measure();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    return () => observer?.disconnect();
  }, [activated, rowKey, layoutKey]);
  const deferredHeight = heightRef.current ?? estimatedHeight;
  return (
    <div
      ref={rootRef}
      data-viewport-row-key={rowKey}
      data-viewport-active={activated ? "true" : "false"}
      onDragStartCapture={() => {
        if (rootRef.current) rootRef.current.dataset.viewportRetain = "true";
      }}
      onDragEndCapture={() => {
        if (rootRef.current) delete rootRef.current.dataset.viewportRetain;
        updateRef.current?.();
      }}
      className={!activated && deferredHeight ? "esp-layout-height" : undefined}
      data-layout-height={
        !activated && deferredHeight ? `${deferredHeight}px` : undefined
      }
    >
      {activated ? render() : placeholder}
    </div>
  );
};

/** Warm at most the current and following visit; leaving the range releases controls. */
export function prewarmViewportContent(element: HTMLElement): () => void {
  const registry = registries.get(element.ownerDocument);
  if (!registry) return () => {};
  const keys: string[] = [];
  let ancestor: HTMLElement | null = element;
  while (ancestor) {
    const key = ancestor.dataset.viewportRowKey;
    if (key) {
      requestKey(registry, key);
      keys.push(key);
    }
    ancestor = ancestor.parentElement;
  }
  element.dispatchEvent(new Event(REVEAL_EVENT, { bubbles: true }));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) releaseKey(registry, key);
    for (const [root, subscription] of registry.subscribers)
      if (keys.includes((root as HTMLElement).dataset.viewportRowKey ?? ""))
        subscription.update();
  };
}
