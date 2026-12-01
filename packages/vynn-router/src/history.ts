export type HistoryListener = (location: string) => void;

export type ScrollPosition = {
  x: number;
  y: number;
};

export type RouterHistory = {
  readonly location: string;
  push(to: string): void;
  replace(to: string): void;
  listen(listener: HistoryListener): () => void;
  /** Internal handoff used by the router after a destination branch commits. */
  onNavigationCommit?(
    previousLocation: string,
    nextLocation: string,
    branchChanged: boolean,
  ): void;
  /** Internal handoff used after the deepest destination route has rendered. */
  onRouteRendered?(): void;
  dispose?(): void;
};

export type MemoryHistory = RouterHistory & {
  readonly entries: readonly string[];
  readonly index: number;
  go(delta: number): void;
  back(): void;
  forward(): void;
};

export type MemoryHistoryOptions = {
  initialEntries?: string[];
  initialIndex?: number;
};

function resolveMemoryLocation(to: string, from: string): string {
  const target = new URL(to, new URL(from, "http://vynn.local"));
  return target.pathname + target.search + target.hash;
}

/**
 * Creates an in-memory history implementation.
 *
 * It is useful for tests, embedded routers, and server-side router instances.
 * It never reads or mutates the browser URL.
 */
export function createMemoryHistory(options: MemoryHistoryOptions = {}): MemoryHistory {
  const inputEntries = options.initialEntries?.length ? options.initialEntries : ["/"];
  const entries = inputEntries.reduce<string[]>((result, entry) => {
    const previous = result[result.length - 1] ?? "/";
    result.push(resolveMemoryLocation(entry, previous));
    return result;
  }, []);

  const requestedIndex =
    typeof options.initialIndex === "number" && Number.isFinite(options.initialIndex)
      ? Math.trunc(options.initialIndex)
      : entries.length - 1;
  let index = Math.max(0, Math.min(requestedIndex, entries.length - 1));

  const listeners = new Set<HistoryListener>();
  const getLocation = () => entries[index] ?? "/";

  const notify = () => {
    const location = getLocation();
    for (const listener of listeners) listener(location);
  };

  const go = (delta: number) => {
    if (!Number.isFinite(delta)) return;

    const nextIndex = Math.max(0, Math.min(index + Math.trunc(delta), entries.length - 1));
    if (nextIndex === index) return;

    index = nextIndex;
    notify();
  };

  return {
    get location() {
      return getLocation();
    },

    get entries() {
      return entries.slice();
    },

    get index() {
      return index;
    },

    push(to) {
      const current = getLocation();
      const next = resolveMemoryLocation(to, current);
      if (next === current) return;

      entries.splice(index + 1);
      entries.push(next);
      index = entries.length - 1;
      notify();
    },

    replace(to) {
      const current = getLocation();
      const next = resolveMemoryLocation(to, current);
      if (next === current) return;

      entries[index] = next;
      notify();
    },

    go,

    back() {
      go(-1);
    },

    forward() {
      go(1);
    },

    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

type ScrollMetadata = ScrollPosition & {
  key: string;
  containers: Record<string, ScrollPosition>;
};

type ScrollSnapshot = Pick<ScrollMetadata, "x" | "y" | "containers">;

type PendingScroll =
  | {
      behavior: "top";
      location: string;
      committed: boolean;
    }
  | {
      behavior: "hash";
      location: string;
      committed: boolean;
    }
  | {
      behavior: "restore";
      location: string;
      position: ScrollPosition;
      fallbackToHash: boolean;
      containers: Record<string, ScrollPosition>;
      committed: boolean;
    };

const SCROLL_STATE_KEY = "__vynn_router_scroll_v1__";
const USER_STATE_KEY = "__vynn_router_user_state_v1__";
let entrySequence = 0;

function readScrollMetadata(state: unknown): ScrollMetadata | undefined {
  if (!state || typeof state !== "object") return undefined;

  const value = (state as Record<string, unknown>)[SCROLL_STATE_KEY];
  if (!value || typeof value !== "object") return undefined;

  const metadata = value as Partial<ScrollMetadata>;
  if (
    typeof metadata.key !== "string" ||
    !Number.isFinite(metadata.x) ||
    !Number.isFinite(metadata.y)
  ) {
    return undefined;
  }

  const containers =
    metadata.containers && typeof metadata.containers === "object"
      ? Object.fromEntries(
          Object.entries(metadata.containers).filter(
            ([, position]) =>
              position !== null &&
              typeof position === "object" &&
              Number.isFinite((position as ScrollPosition).x) &&
              Number.isFinite((position as ScrollPosition).y),
          ),
        ) as Record<string, ScrollPosition>
      : {};

  return {
    key: metadata.key,
    x: metadata.x as number,
    y: metadata.y as number,
    containers,
  };
}

function withScrollMetadata(state: unknown, metadata: ScrollMetadata): unknown {
  if (state && typeof state === "object") {
    const prototype = Object.getPrototypeOf(state);
    const isPlainObject = prototype === Object.prototype || prototype === null;
    const hasValidMetadata = Boolean(readScrollMetadata(state));

    if (
      isPlainObject &&
      (hasValidMetadata ||
        (!Object.prototype.hasOwnProperty.call(state, SCROLL_STATE_KEY) &&
          !Object.prototype.hasOwnProperty.call(state, USER_STATE_KEY)))
    ) {
      return {
        ...(state as Record<string, unknown>),
        [SCROLL_STATE_KEY]: metadata,
      };
    }
  }

  // Keep non-object history state and objects using our reserved keys intact.
  return {
    [SCROLL_STATE_KEY]: metadata,
    [USER_STATE_KEY]: state,
  };
}

function createEntryKey(): string {
  const randomId =
    typeof window.crypto?.randomUUID === "function"
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + "-" + (++entrySequence).toString(36);

  return "vynn-" + randomId;
}

function currentScrollPosition(): ScrollPosition {
  return {
    x: window.scrollX || window.pageXOffset || 0,
    y: window.scrollY || window.pageYOffset || 0,
  };
}

/**
 * Returns explicitly registered scroll containers. The attribute value is a
 * stable key stored in history.state, so it must be unique within the page.
 */
function getScrollContainerElements(): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  const duplicates = new Set<string>();

  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-vynn-scroll-restoration]",
  )) {
    const key = element.getAttribute("data-vynn-scroll-restoration")?.trim();
    if (!key || duplicates.has(key)) continue;

    if (elements.has(key)) {
      elements.delete(key);
      duplicates.add(key);
      continue;
    }

    elements.set(key, element);
  }

  return elements;
}

function currentScrollSnapshot(): ScrollSnapshot {
  const containers: Record<string, ScrollPosition> = {};

  for (const [key, element] of getScrollContainerElements()) {
    containers[key] = {
      x: element.scrollLeft,
      y: element.scrollTop,
    };
  }

  return {
    ...currentScrollPosition(),
    containers,
  };
}

function getHashTarget(location: string): Element | null {
  const hash = new URL(location, window.location.origin).hash;
  if (!hash) return null;

  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep the literal fragment when it contains malformed escapes.
  }

  return document.getElementById(id) ?? document.getElementsByName(id).item(0);
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof window.requestAnimationFrame === "function") {
    const id = window.requestAnimationFrame(() => callback());
    return () => window.cancelAnimationFrame?.(id);
  }

  const id = window.setTimeout(callback, 0);
  return () => window.clearTimeout(id);
}

/**
 * Creates a browser history implementation backed by the History API.
 *
 * Router instances create this automatically in the browser. The optional
 * initial URL is useful when hydrating an application from its server URL.
 */
export function createBrowserHistory(initialUrl?: string): RouterHistory {
  const listeners = new Set<HistoryListener>();
  const scrollPositions = new Map<string, ScrollSnapshot>();

  let listening = false;
  let activeEntryKey: string | undefined;
  let lastNotifiedLocation = "";
  let pendingScroll: PendingScroll | undefined;
  let hashObserver: MutationObserver | undefined;
  let containerObserver: MutationObserver | undefined;
  let scrollRevision = 0;
  let cancelScrollSave: (() => void) | undefined;
  let queuedScrollSave: { key: string; position: ScrollSnapshot } | undefined;
  let previousScrollRestoration: ScrollRestoration | undefined;

  const getLocation = () =>
    window.location.pathname + window.location.search + window.location.hash;

  const createOrReadCurrentEntry = (
    defaultPosition: ScrollSnapshot,
  ): { metadata: ScrollMetadata; created: boolean } => {
    const existing = readScrollMetadata(window.history.state);
    if (existing) {
      return { metadata: existing, created: false };
    }

    const metadata: ScrollMetadata = {
      key: createEntryKey(),
      x: defaultPosition.x,
      y: defaultPosition.y,
      containers: defaultPosition.containers,
    };

    window.history.replaceState(
      withScrollMetadata(window.history.state, metadata),
      "",
      getLocation(),
    );

    return { metadata, created: true };
  };

  const persistCurrentPosition = (position: ScrollSnapshot) => {
    const entry = createOrReadCurrentEntry(position);
    activeEntryKey = entry.metadata.key;

    const metadata = {
      ...entry.metadata,
      x: position.x,
      y: position.y,
      containers: position.containers,
    };

    scrollPositions.set(metadata.key, position);
    window.history.replaceState(
      withScrollMetadata(window.history.state, metadata),
      "",
      getLocation(),
    );
  };

  const flushQueuedScrollSave = () => {
    if (cancelScrollSave) {
      cancelScrollSave();
      cancelScrollSave = undefined;
    }

    const queued = queuedScrollSave;
    queuedScrollSave = undefined;

    if (!queued || queued.key !== activeEntryKey) return;

    const currentMetadata = readScrollMetadata(window.history.state);
    if (!currentMetadata || currentMetadata.key !== queued.key) return;

    const metadata = {
      ...currentMetadata,
      x: queued.position.x,
      y: queued.position.y,
      containers: queued.position.containers,
    };

    window.history.replaceState(
      withScrollMetadata(window.history.state, metadata),
      "",
      getLocation(),
    );
  };

  const saveScrollOnNextFrame = () => {
    if (!activeEntryKey) return;

    const position = currentScrollSnapshot();
    scrollPositions.set(activeEntryKey, position);
    queuedScrollSave = {
      key: activeEntryKey,
      position,
    };

    if (!cancelScrollSave) {
      cancelScrollSave = scheduleFrame(() => {
        cancelScrollSave = undefined;
        flushQueuedScrollSave();
      });
    }
  };

  const cancelPendingScroll = () => {
    scrollRevision++;
    pendingScroll = undefined;
    hashObserver?.disconnect();
    hashObserver = undefined;
    containerObserver?.disconnect();
    containerObserver = undefined;
  };

  const queuePendingScroll = (pending: PendingScroll) => {
    cancelPendingScroll();
    pendingScroll = pending;
  };

  const scrollToPendingHash = (pending: PendingScroll, revision: number) => {
    let observer: MutationObserver | undefined;

    const clearObserver = () => {
      observer?.disconnect();
      if (hashObserver === observer) hashObserver = undefined;
    };

    const attempt = () => {
      if (
        revision !== scrollRevision ||
        pendingScroll !== pending ||
        getLocation() !== pending.location
      ) {
        clearObserver();
        if (pendingScroll === pending) pendingScroll = undefined;
        return true;
      }

      const target = getHashTarget(pending.location);
      if (!target || typeof (target as HTMLElement).scrollIntoView !== "function") {
        return false;
      }

      clearObserver();
      pendingScroll = undefined;
      (target as HTMLElement).scrollIntoView();
      return true;
    };

    scheduleFrame(() => {
      if (attempt()) return;
      if (typeof MutationObserver !== "function") return;

      observer = new MutationObserver(() => {
        if (attempt()) {
          clearObserver();
        }
      });

      hashObserver?.disconnect();
      hashObserver = observer;
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });

      // Check again after observing to avoid missing a target inserted between
      // the first lookup and observer registration.
      if (attempt()) {
        clearObserver();
      }
    });
  };

  const applyScrollContainers = (
    pending: PendingScroll,
    revision: number,
    positions: Record<string, ScrollPosition>,
    reset: boolean,
  ) => {
    let observer: MutationObserver | undefined;

    const clearObserver = () => {
      observer?.disconnect();
      if (containerObserver === observer) containerObserver = undefined;
    };

    const attempt = () => {
      if (
        revision !== scrollRevision ||
        pendingScroll !== pending ||
        getLocation() !== pending.location
      ) {
        clearObserver();
        if (pendingScroll === pending) pendingScroll = undefined;
        return true;
      }

      const elements = getScrollContainerElements();
      const requested = reset
        ? [...elements.entries()].map(([key]) => [key, { x: 0, y: 0 }] as const)
        : Object.entries(positions);
      let complete = true;

      for (const [key, position] of requested) {
        const element = elements.get(key);
        if (!element) {
          complete = false;
          continue;
        }

        // Avoid clamping a saved offset while lazy content is still expanding.
        const maxX = Math.max(0, element.scrollWidth - element.clientWidth);
        const maxY = Math.max(0, element.scrollHeight - element.clientHeight);
        if (position.x > maxX || position.y > maxY) {
          complete = false;
          continue;
        }

        element.scrollLeft = position.x;
        element.scrollTop = position.y;

        if (
          Math.abs(element.scrollLeft - position.x) > 1 ||
          Math.abs(element.scrollTop - position.y) > 1
        ) {
          complete = false;
        }
      }

      if (complete) {
        clearObserver();
        if (pendingScroll === pending) pendingScroll = undefined;
        return true;
      }

      return false;
    };

    scheduleFrame(() => {
      if (attempt()) return;
      if (typeof MutationObserver !== "function") return;

      observer = new MutationObserver(() => {
        if (attempt()) clearObserver();
      });
      containerObserver?.disconnect();
      containerObserver = observer;
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });

      if (attempt()) clearObserver();
    });
  };

  const applyPendingScroll = () => {
    const pending = pendingScroll;
    if (!pending?.committed) return;

    const revision = ++scrollRevision;

    if (pending.behavior === "hash") {
      scrollToPendingHash(pending, revision);
      return;
    }

    if (pending.behavior === "restore" && pending.fallbackToHash) {
      scrollToPendingHash(pending, revision);
      return;
    }

    scheduleFrame(() => {
      if (
        revision !== scrollRevision ||
        pendingScroll !== pending ||
        getLocation() !== pending.location
      ) {
        return;
      }

      if (pending.behavior === "top") {
        window.scrollTo(0, 0);
        applyScrollContainers(pending, revision, {}, true);
      } else {
        window.scrollTo(pending.position.x, pending.position.y);
        applyScrollContainers(
          pending,
          revision,
          pending.behavior === "restore" ? pending.containers : {},
          false,
        );
      }

      if (pending.behavior === "restore" && Object.keys(pending.containers).length === 0) {
        pendingScroll = undefined;
      }
    });
  };

  const updatePendingScroll = (previous: string, next: string) => {
    const previousUrl = new URL(previous, window.location.origin);
    const nextUrl = new URL(next, window.location.origin);

    let behavior: "top" | "hash" | undefined;
    if (
      nextUrl.hash &&
      (nextUrl.pathname !== previousUrl.pathname || nextUrl.hash !== previousUrl.hash)
    ) {
      behavior = "hash";
    } else if (nextUrl.pathname !== previousUrl.pathname) {
      behavior = "top";
    }

    if (!behavior) {
      const queryOnlyUpdate =
        nextUrl.pathname === previousUrl.pathname &&
        nextUrl.hash === previousUrl.hash;

      if (queryOnlyUpdate && pendingScroll) {
        // Carry an in-flight navigation's scroll action across query updates.
        pendingScroll.location = next;
      } else if (!queryOnlyUpdate) {
        cancelPendingScroll();
      }
      return;
    }

    queuePendingScroll({
      behavior,
      location: next,
      committed: false,
    });
  };

  const notify = () => {
    const location = getLocation();
    lastNotifiedLocation = location;

    for (const listener of listeners) {
      listener(location);
    }
  };

  const onPopState = () => {
    if (activeEntryKey) {
      scrollPositions.set(activeEntryKey, currentScrollSnapshot());
    }

    const entry = createOrReadCurrentEntry({ x: 0, y: 0, containers: {} });
    activeEntryKey = entry.metadata.key;

    const position =
      scrollPositions.get(entry.metadata.key) ??
      {
        x: entry.metadata.x,
        y: entry.metadata.y,
        containers: entry.metadata.containers,
      };
    scrollPositions.set(entry.metadata.key, position);

    const location = getLocation();
    queuePendingScroll({
      behavior: "restore",
      location,
      position: { x: position.x, y: position.y },
      fallbackToHash: entry.created && Boolean(new URL(location, window.location.origin).hash),
      containers: position.containers,
      committed: false,
    });

    notify();
  };

  const onHashChange = () => {
    const location = getLocation();
    if (location === lastNotifiedLocation) return;

    const previous = lastNotifiedLocation || location;
    const previousUrl = new URL(previous, window.location.origin);
    const nextUrl = new URL(location, window.location.origin);

    if (nextUrl.hash && nextUrl.hash !== previousUrl.hash) {
      queuePendingScroll({
        behavior: "hash",
        location,
        committed: false,
      });
    } else if (!nextUrl.hash) {
      cancelPendingScroll();
    }

    notify();
  };

  const onPageHide = () => {
    persistCurrentPosition(currentScrollSnapshot());
  };

  const attach = () => {
    if (listening || listeners.size === 0) return;

    previousScrollRestoration = window.history.scrollRestoration ?? "auto";
    window.history.scrollRestoration = "manual";

    const initialPosition = currentScrollSnapshot();
    const entry = createOrReadCurrentEntry(initialPosition);
    activeEntryKey = entry.metadata.key;

    const savedPosition: ScrollSnapshot = {
      x: entry.metadata.x,
      y: entry.metadata.y,
      containers: entry.metadata.containers,
    };
    scrollPositions.set(entry.metadata.key, savedPosition);

    if (entry.created) {
      persistCurrentPosition(initialPosition);
    } else {
      // Keep the previous document's saved values. Writing the new document's
      // initial zero offsets here would erase the position we need on reload.
      pendingScroll = {
        behavior: "restore",
        location: getLocation(),
        position: { x: savedPosition.x, y: savedPosition.y },
        containers: savedPosition.containers,
        fallbackToHash: false,
        committed: true,
      };
    }

    lastNotifiedLocation = getLocation();

    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("scroll", saveScrollOnNextFrame, { passive: true });
    document.addEventListener("scroll", saveScrollOnNextFrame, {
      passive: true,
      capture: true,
    });
    window.addEventListener("pagehide", onPageHide);
    listening = true;
  };

  const detach = () => {
    if (!listening) return;

    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("hashchange", onHashChange);
    window.removeEventListener("scroll", saveScrollOnNextFrame);
    document.removeEventListener("scroll", saveScrollOnNextFrame, true);
    window.removeEventListener("pagehide", onPageHide);

    flushQueuedScrollSave();
    persistCurrentPosition(currentScrollSnapshot());
    cancelPendingScroll();

    if (
      previousScrollRestoration !== undefined &&
      window.history.scrollRestoration === "manual"
    ) {
      window.history.scrollRestoration = previousScrollRestoration;
    }

    previousScrollRestoration = undefined;
    listening = false;
  };

  if (initialUrl) {
    const target = new URL(initialUrl, window.location.href);
    if (target.origin === window.location.origin && target.href !== window.location.href) {
      window.history.replaceState(window.history.state, "", target.href);
    }
  }

  lastNotifiedLocation = getLocation();

  const update = (to: string, action: "push" | "replace") => {
    const target = new URL(to, window.location.href);

    if (target.origin !== window.location.origin) {
      window.location.assign(target.href);
      return;
    }

    const current = getLocation();
    const next = target.pathname + target.search + target.hash;
    if (next === current) return;

    const currentPosition = currentScrollSnapshot();
    persistCurrentPosition(currentPosition);
    updatePendingScroll(current, next);

    if (action === "replace") {
      const currentMetadata = readScrollMetadata(window.history.state);
      if (currentMetadata) {
        const nextMetadata = {
          ...currentMetadata,
          x:
            pendingScroll?.behavior === "top" || pendingScroll?.behavior === "hash"
              ? 0
              : currentPosition.x,
          y:
            pendingScroll?.behavior === "top" || pendingScroll?.behavior === "hash"
              ? 0
              : currentPosition.y,
          containers:
            pendingScroll?.behavior === "top" || pendingScroll?.behavior === "hash"
              ? {}
              : currentPosition.containers,
        };
        scrollPositions.set(nextMetadata.key, {
          x: nextMetadata.x,
          y: nextMetadata.y,
          containers: nextMetadata.containers,
        });
        window.history.replaceState(
          withScrollMetadata(window.history.state, nextMetadata),
          "",
          next,
        );
      } else {
        window.history.replaceState(window.history.state, "", next);
      }
    } else {
      const preservePosition =
        pendingScroll === undefined ||
        (pendingScroll.location === next && !["top", "hash"].includes(pendingScroll.behavior));
      const metadata: ScrollMetadata = {
        key: createEntryKey(),
        x: preservePosition ? currentPosition.x : 0,
        y: preservePosition ? currentPosition.y : 0,
        containers: preservePosition ? currentPosition.containers : {},
      };

      activeEntryKey = metadata.key;
      scrollPositions.set(metadata.key, {
        x: metadata.x,
        y: metadata.y,
        containers: metadata.containers,
      });
      window.history.pushState(withScrollMetadata(null, metadata), "", next);
    }

    activeEntryKey = readScrollMetadata(window.history.state)?.key ?? activeEntryKey;
    notify();
  };

  return {
    get location() {
      return getLocation();
    },

    push(to) {
      update(to, "push");
    },

    replace(to) {
      update(to, "replace");
    },

    onNavigationCommit(_previousLocation, nextLocation, branchChanged) {
      const pending = pendingScroll;
      if (!pending || pending.location !== nextLocation) return;

      pending.committed = true;

      if (!branchChanged) {
        applyPendingScroll();
      }
    },

    onRouteRendered() {
      applyPendingScroll();
    },

    listen(listener) {
      listeners.add(listener);
      attach();

      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detach();
      };
    },

    dispose() {
      listeners.clear();
      detach();
    },
  };
}
