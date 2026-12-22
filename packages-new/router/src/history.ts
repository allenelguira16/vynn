import type {
  BrowserHistoryOptions,
  MemoryHistory,
  MemoryHistoryOptions,
  RouterHistory
} from "./types.js";
import { parseLocation, resolvePath, serializeLocation } from "./path.js";

export type HistoryListener = (location: string) => void;

type ScrollPosition = { x: number; y: number };
type ScrollMetadata = ScrollPosition & { key: string };
type PendingScroll =
  | { behavior: "top"; location: string; committed: boolean }
  | { behavior: "hash"; location: string; committed: boolean }
  | {
      behavior: "restore";
      location: string;
      position: ScrollPosition;
      fallbackToHash: boolean;
      committed: boolean;
    };

const SCROLL_STATE_KEY = "__vynn_router_scroll_v1__";
const USER_STATE_KEY = "__vynn_router_user_state_v1__";
let entrySequence = 0;

function resolveEntry(to: string, from: string): string {
  return serializeLocation(resolvePath(to, parseLocation(from)));
}

function readScrollMetadata(state: unknown): ScrollMetadata | undefined {
  if (!state || typeof state !== "object") return undefined;
  const value = (state as Record<string, unknown>)[SCROLL_STATE_KEY];
  if (!value || typeof value !== "object") return undefined;

  const metadata = value as Partial<ScrollMetadata>;
  if (
    typeof metadata.key !== "string" ||
    !Number.isFinite(metadata.x) ||
    !Number.isFinite(metadata.y)
  ) return undefined;

  return {
    key: metadata.key,
    x: metadata.x as number,
    y: metadata.y as number
  };
}

function withScrollMetadata(state: unknown, metadata: ScrollMetadata): unknown {
  if (state && typeof state === "object") {
    const prototype = Object.getPrototypeOf(state);
    const plainObject = prototype === Object.prototype || prototype === null;
    const hasScrollKey = Object.prototype.hasOwnProperty.call(state, SCROLL_STATE_KEY);
    const hasUserKey = Object.prototype.hasOwnProperty.call(state, USER_STATE_KEY);

    if (plainObject && (!hasUserKey || hasScrollKey)) {
      return { ...(state as Record<string, unknown>), [SCROLL_STATE_KEY]: metadata };
    }
  }

  return {
    [SCROLL_STATE_KEY]: metadata,
    [USER_STATE_KEY]: state
  };
}

function createEntryKey(): string {
  const randomId = typeof window.crypto?.randomUUID === "function"
    ? window.crypto.randomUUID()
    : Date.now().toString(36) + "-" + (++entrySequence).toString(36);
  return "vynn-" + randomId;
}

function currentScrollPosition(): ScrollPosition {
  return {
    x: window.scrollX || window.pageXOffset || 0,
    y: window.scrollY || window.pageYOffset || 0
  };
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof window.requestAnimationFrame === "function") {
    const id = window.requestAnimationFrame(callback);
    return () => window.cancelAnimationFrame?.(id);
  }
  const id = window.setTimeout(callback, 0);
  return () => window.clearTimeout(id);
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

export function createMemoryHistory(options: MemoryHistoryOptions = {}): MemoryHistory {
  const source = options.initialEntries?.length ? options.initialEntries : ["/"];
  const entries = source.reduce<string[]>((result, item) => {
    result.push(resolveEntry(item, result.at(-1) ?? "/"));
    return result;
  }, []);
  let index = Math.max(
    0,
    Math.min(
      Number.isFinite(options.initialIndex) ? Math.trunc(options.initialIndex!) : entries.length - 1,
      entries.length - 1
    )
  );
  const listeners = new Set<HistoryListener>();
  let disposed = false;

  const notify = () => {
    if (disposed) return;
    const location = entries[index] ?? "/";
    for (const listener of [...listeners]) listener(location);
  };
  const go = (delta: number) => {
    if (!Number.isFinite(delta)) return;
    const next = Math.max(0, Math.min(index + Math.trunc(delta), entries.length - 1));
    if (next === index) return;
    index = next;
    notify();
  };

  return {
    get location() { return entries[index] ?? "/"; },
    get entries() { return entries.slice(); },
    get index() { return index; },
    push(to) {
      const next = resolveEntry(to, entries[index] ?? "/");
      if (next === (entries[index] ?? "/")) return;
      entries.splice(index + 1);
      entries.push(next);
      index = entries.length - 1;
      notify();
    },
    replace(to) {
      const next = resolveEntry(to, entries[index] ?? "/");
      if (next === (entries[index] ?? "/")) return;
      entries[index] = next;
      notify();
    },
    listen(listener) {
      if (disposed) throw new Error("[Vynn router] Cannot subscribe to disposed history.");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    go,
    back() { go(-1); },
    forward() { go(1); },
    dispose() {
      disposed = true;
      listeners.clear();
    }
  };
}

/**
 * Creates a browser history implementation with per-entry scroll snapshots.
 * Route commits and completed route renders are separate phases so hash and
 * restoration scrolling never race the destination DOM.
 */
export function createBrowserHistory(
  initialUrl?: string,
  options: BrowserHistoryOptions = {}
): RouterHistory {
  const shouldRestoreScroll = options.scrollRestoration !== false;
  const listeners = new Set<HistoryListener>();
  const scrollPositions = new Map<string, ScrollPosition>();

  let listening = false;
  let disposed = false;
  let activeEntryKey: string | undefined;
  let lastNotifiedLocation = "";
  let pendingScroll: PendingScroll | undefined;
  let hashObserver: MutationObserver | undefined;
  let cancelScrollFrame: (() => void) | undefined;
  let cancelScrollSave: (() => void) | undefined;
  let queuedScrollSave: { key: string; position: ScrollPosition } | undefined;
  let scrollRevision = 0;
  let previousScrollRestoration: ScrollRestoration | undefined;

  const getLocation = () =>
    window.location.pathname + window.location.search + window.location.hash;

  const createOrReadCurrentEntry = (
    defaultPosition: ScrollPosition
  ): { metadata: ScrollMetadata; created: boolean } => {
    const existing = readScrollMetadata(window.history.state);
    if (existing) return { metadata: existing, created: false };

    const metadata = {
      key: createEntryKey(),
      x: defaultPosition.x,
      y: defaultPosition.y
    };
    window.history.replaceState(
      withScrollMetadata(window.history.state, metadata),
      "",
      getLocation()
    );
    return { metadata, created: true };
  };

  const writeCurrentEntry = (metadata: ScrollMetadata) => {
    window.history.replaceState(
      withScrollMetadata(window.history.state, metadata),
      "",
      getLocation()
    );
  };

  const persistCurrentPosition = (position: ScrollPosition) => {
    const entry = createOrReadCurrentEntry(position);
    activeEntryKey = entry.metadata.key;
    const metadata = { ...entry.metadata, x: position.x, y: position.y };
    scrollPositions.set(metadata.key, position);
    writeCurrentEntry(metadata);
  };

  const flushQueuedScrollSave = () => {
    cancelScrollSave?.();
    cancelScrollSave = undefined;
    const queued = queuedScrollSave;
    queuedScrollSave = undefined;
    if (!queued || queued.key !== activeEntryKey) return;

    const current = readScrollMetadata(window.history.state);
    if (!current || current.key !== queued.key) return;

    const metadata = {
      ...current,
      x: queued.position.x,
      y: queued.position.y
    };
    scrollPositions.set(metadata.key, queued.position);
    writeCurrentEntry(metadata);
  };

  const saveScrollOnNextFrame = () => {
    if (!activeEntryKey) return;
    const position = currentScrollPosition();
    scrollPositions.set(activeEntryKey, position);
    queuedScrollSave = { key: activeEntryKey, position };

    if (!cancelScrollSave) {
      cancelScrollSave = scheduleFrame(() => {
        cancelScrollSave = undefined;
        flushQueuedScrollSave();
      });
    }
  };

  const clearHashObserver = () => {
    hashObserver?.disconnect();
    hashObserver = undefined;
  };

  const cancelPendingScroll = () => {
    scrollRevision++;
    pendingScroll = undefined;
    cancelScrollFrame?.();
    cancelScrollFrame = undefined;
    clearHashObserver();
  };

  const queuePendingScroll = (pending: PendingScroll) => {
    cancelPendingScroll();
    pendingScroll = pending;
  };

  const scrollToPendingHash = (pending: PendingScroll, revision: number) => {
    const attempt = (): boolean => {
      if (
        revision !== scrollRevision ||
        pendingScroll !== pending ||
        getLocation() !== pending.location
      ) {
        if (pendingScroll === pending) pendingScroll = undefined;
        clearHashObserver();
        return true;
      }

      const target = getHashTarget(pending.location);
      if (!target || typeof (target as HTMLElement).scrollIntoView !== "function") return false;

      clearHashObserver();
      pendingScroll = undefined;
      (target as HTMLElement).scrollIntoView();
      return true;
    };

    cancelScrollFrame = scheduleFrame(() => {
      cancelScrollFrame = undefined;
      if (attempt()) return;
      if (typeof MutationObserver !== "function") {
        pendingScroll = undefined;
        return;
      }

      const observer = new MutationObserver(() => {
        if (attempt()) {
          observer.disconnect();
          if (hashObserver === observer) hashObserver = undefined;
        }
      });
      clearHashObserver();
      hashObserver = observer;
      observer.observe(document.documentElement, { childList: true, subtree: true });
      if (attempt()) {
        observer.disconnect();
        if (hashObserver === observer) hashObserver = undefined;
      }
    });
  };

  const applyPendingScroll = () => {
    const pending = pendingScroll;
    if (!pending?.committed) return;

    const revision = ++scrollRevision;
    cancelScrollFrame?.();
    cancelScrollFrame = undefined;

    if (
      pending.behavior === "hash" ||
      (pending.behavior === "restore" && pending.fallbackToHash)
    ) {
      scrollToPendingHash(pending, revision);
      return;
    }

    cancelScrollFrame = scheduleFrame(() => {
      cancelScrollFrame = undefined;
      if (
        revision !== scrollRevision ||
        pendingScroll !== pending ||
        getLocation() !== pending.location
      ) return;

      if (pending.behavior === "top") {
        window.scrollTo(0, 0);
      } else {
        window.scrollTo(pending.position.x, pending.position.y);
      }
      pendingScroll = undefined;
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
        pendingScroll.location = next;
      } else if (!queryOnlyUpdate) {
        cancelPendingScroll();
      }
      return;
    }

    queuePendingScroll({
      behavior,
      location: next,
      committed: false
    });
  };

  const notify = () => {
    const location = getLocation();
    lastNotifiedLocation = location;
    for (const listener of [...listeners]) listener(location);
  };

  const onPopState = () => {
    if (shouldRestoreScroll) {
      if (activeEntryKey) {
        scrollPositions.set(activeEntryKey, currentScrollPosition());
      }

      const entry = createOrReadCurrentEntry({ x: 0, y: 0 });
      activeEntryKey = entry.metadata.key;
      const position = scrollPositions.get(entry.metadata.key) ?? {
        x: entry.metadata.x,
        y: entry.metadata.y
      };
      scrollPositions.set(entry.metadata.key, position);
      queuePendingScroll({
        behavior: "restore",
        location: getLocation(),
        position,
        fallbackToHash: entry.created && Boolean(new URL(getLocation(), window.location.origin).hash),
        committed: false
      });
    }
    notify();
  };

  const onHashChange = () => {
    const location = getLocation();
    if (location === lastNotifiedLocation) return;

    if (shouldRestoreScroll) {
      const previous = lastNotifiedLocation || location;
      const previousUrl = new URL(previous, window.location.origin);
      const nextUrl = new URL(location, window.location.origin);

      if (nextUrl.hash && nextUrl.hash !== previousUrl.hash) {
        queuePendingScroll({ behavior: "hash", location, committed: false });
      } else if (!nextUrl.hash) {
        cancelPendingScroll();
      }
    }
    notify();
  };

  const onPageHide = () => {
    flushQueuedScrollSave();
    if (shouldRestoreScroll) persistCurrentPosition(currentScrollPosition());
  };

  const attach = () => {
    if (listening || listeners.size === 0 || disposed) return;

    if (shouldRestoreScroll) {
      previousScrollRestoration = window.history.scrollRestoration ?? "auto";
      window.history.scrollRestoration = "manual";

      const position = currentScrollPosition();
      const entry = createOrReadCurrentEntry(position);
      activeEntryKey = entry.metadata.key;
      const saved = { x: entry.metadata.x, y: entry.metadata.y };
      scrollPositions.set(entry.metadata.key, saved);

      if (entry.created) {
        persistCurrentPosition(position);
      } else {
        pendingScroll = {
          behavior: "restore",
          location: getLocation(),
          position: saved,
          fallbackToHash: false,
          committed: true
        };
      }
    }

    lastNotifiedLocation = getLocation();
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
    if (shouldRestoreScroll) {
      window.addEventListener("scroll", saveScrollOnNextFrame, { passive: true });
      window.addEventListener("pagehide", onPageHide);
    }
    listening = true;
  };

  const detach = () => {
    if (!listening) return;
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("hashchange", onHashChange);

    if (shouldRestoreScroll) {
      window.removeEventListener("scroll", saveScrollOnNextFrame);
      window.removeEventListener("pagehide", onPageHide);
      flushQueuedScrollSave();
      persistCurrentPosition(currentScrollPosition());
      cancelPendingScroll();

      if (
        previousScrollRestoration !== undefined &&
        window.history.scrollRestoration === "manual"
      ) {
        window.history.scrollRestoration = previousScrollRestoration;
      }
      previousScrollRestoration = undefined;
    }
    listening = false;
  };

  const update = (to: string, action: "push" | "replace") => {
    if (disposed) return;
    const target = new URL(to, window.location.href);
    if (target.origin !== window.location.origin) {
      window.location.assign(target.href);
      return;
    }

    const previous = getLocation();
    const next = target.pathname + target.search + target.hash;
    if (next === previous) return;

    if (!shouldRestoreScroll) {
      if (action === "replace") window.history.replaceState(window.history.state, "", next);
      else window.history.pushState(window.history.state, "", next);
      notify();
      return;
    }

    flushQueuedScrollSave();
    const position = currentScrollPosition();
    persistCurrentPosition(position);
    updatePendingScroll(previous, next);

    if (action === "replace") {
      const current = readScrollMetadata(window.history.state) ?? {
        key: activeEntryKey ?? createEntryKey(),
        x: position.x,
        y: position.y
      };
      const resetsPosition =
        pendingScroll?.location === next &&
        (pendingScroll.behavior === "top" || pendingScroll.behavior === "hash");
      const metadata = {
        ...current,
        x: resetsPosition ? 0 : position.x,
        y: resetsPosition ? 0 : position.y
      };
      activeEntryKey = metadata.key;
      scrollPositions.set(metadata.key, { x: metadata.x, y: metadata.y });
      window.history.replaceState(withScrollMetadata(window.history.state, metadata), "", next);
    } else {
      const preservesPosition = !(
        pendingScroll?.location === next &&
        (pendingScroll.behavior === "top" || pendingScroll.behavior === "hash")
      );
      const metadata: ScrollMetadata = {
        key: createEntryKey(),
        x: preservesPosition ? position.x : 0,
        y: preservesPosition ? position.y : 0
      };
      activeEntryKey = metadata.key;
      scrollPositions.set(metadata.key, { x: metadata.x, y: metadata.y });
      window.history.pushState(withScrollMetadata(null, metadata), "", next);
    }
    notify();
  };

  if (initialUrl) {
    const target = new URL(initialUrl, window.location.href);
    if (target.origin === window.location.origin) {
      const next = target.pathname + target.search + target.hash;
      if (next !== getLocation()) window.history.replaceState(window.history.state, "", next);
    }
  }

  lastNotifiedLocation = getLocation();

  return {
    get location() { return getLocation(); },
    push(to) { update(to, "push"); },
    replace(to) { update(to, "replace"); },
    onNavigationCommit(_previousLocation, nextLocation, branchChanged) {
      if (!shouldRestoreScroll) return;
      const pending = pendingScroll;
      if (!pending || pending.location !== nextLocation) return;
      pending.committed = true;
      if (!branchChanged) applyPendingScroll();
    },
    onRouteRendered() {
      if (shouldRestoreScroll) applyPendingScroll();
    },
    listen(listener) {
      if (disposed) throw new Error("[Vynn router] Cannot subscribe to disposed history.");
      listeners.add(listener);
      attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detach();
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      detach();
    }
  };
}
