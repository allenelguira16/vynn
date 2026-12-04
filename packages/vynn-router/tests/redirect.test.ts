import { afterEach, describe, expect, it, vi } from "vitest";

import { redirect, isClientRedirect, commitClientRedirect } from "../src/redirect";
import { updateDefaultLocation } from "../src/location";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  updateDefaultLocation({ pathname: "/", search: "", hash: "" });
  vi.restoreAllMocks();
});

describe("client redirects", () => {
  it("throws an internal signal with a URL resolved from the current location", () => {
    window.history.replaceState(null, "", "/account?tab=profile");
    updateDefaultLocation({ pathname: "/account", search: "?tab=profile", hash: "#security" });

    let signal: unknown;
    try {
      redirect("../login?next=account");
    } catch (error) {
      signal = error;
    }

    expect(isClientRedirect(signal)).toBe(true);
    expect(signal).toMatchObject({
      name: "ClientRedirectSignal",
      sourcePathname: "/account",
      sourceSearch: "?tab=profile",
      sourceHash: "#security",
    });
    expect((signal as Error & { target: URL }).target.pathname).toBe("/login");
  });

  it("does not classify ordinary errors as redirect signals", () => {
    expect(isClientRedirect(new Error("failed"))).toBe(false);
    expect(isClientRedirect(null)).toBe(false);
  });

  it("commits a current internal redirect on the next animation frame", () => {
    window.history.replaceState(null, "", "/account");
    updateDefaultLocation({ pathname: "/account", search: "", hash: "" });

    let signal: unknown;
    try {
      redirect("/login?reason=expired");
    } catch (error) {
      signal = error;
    }

    let frame: FrameRequestCallback | undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frame = callback;
      return 1;
    });

    commitClientRedirect(signal, () => true, { pathname: "/account", search: "", hash: "" });
    expect(window.location.pathname).toBe("/account");

    frame?.(0);
    expect(window.location.pathname).toBe("/login");
    expect(window.location.search).toBe("?reason=expired");
  });

  it("ignores redirects that are stale or belong to another route location", () => {
    window.history.replaceState(null, "", "/account");
    updateDefaultLocation({ pathname: "/account", search: "", hash: "" });

    let signal: unknown;
    try {
      redirect("/login");
    } catch (error) {
      signal = error;
    }

    let frame: FrameRequestCallback | undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frame = callback;
      return 1;
    });

    commitClientRedirect(signal, () => false, { pathname: "/account", search: "", hash: "" });
    frame?.(0);
    expect(window.location.pathname).toBe("/account");

    commitClientRedirect(signal, () => true, { pathname: "/other", search: "", hash: "" });
    frame?.(0);
    expect(window.location.pathname).toBe("/account");
  });

  it("ignores non-redirect errors without scheduling a commit", () => {
    const schedule = vi.spyOn(window, "requestAnimationFrame");

    commitClientRedirect(new Error("ordinary failure"));

    expect(schedule).not.toHaveBeenCalled();
  });

  it("uses the timeout fallback and default freshness guard when animation frames are unavailable", () => {
    window.history.replaceState(null, "", "/account");
    updateDefaultLocation({ pathname: "/account", search: "", hash: "" });

    let signal: unknown;
    try {
      redirect("/login?source=guard");
    } catch (error) {
      signal = error;
    }

    const animationFrameDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "requestAnimationFrame",
    );
    let timeoutCallback: TimerHandler | undefined;
    const timeout = vi.spyOn(window, "setTimeout").mockImplementation((handler) => {
      timeoutCallback = handler;
      return 1;
    });

    try {
      Object.defineProperty(window, "requestAnimationFrame", {
        configurable: true,
        value: undefined,
      });

      commitClientRedirect(signal);

      expect(timeout).toHaveBeenCalledOnce();
      expect(typeof timeoutCallback).toBe("function");
      (timeoutCallback as () => void)();

      expect(window.location.pathname).toBe("/login");
      expect(window.location.search).toBe("?source=guard");
    } finally {
      if (animationFrameDescriptor) {
        Object.defineProperty(window, "requestAnimationFrame", animationFrameDescriptor);
      } else {
        Reflect.deleteProperty(window, "requestAnimationFrame");
      }
    }
  });

});
