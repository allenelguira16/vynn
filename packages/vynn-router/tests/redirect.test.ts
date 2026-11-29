import { afterEach, describe, expect, it, vi } from "vitest";

import { redirect, isClientRedirect, commitClientRedirect } from "../src/redirect";
import { updateDefaultLocation } from "../src/location";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  updateDefaultLocation({ pathname: "/", search: "" });
  vi.restoreAllMocks();
});

describe("client redirects", () => {
  it("throws an internal signal with a URL resolved from the current location", () => {
    window.history.replaceState(null, "", "/account?tab=profile");
    updateDefaultLocation({ pathname: "/account", search: "?tab=profile" });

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
    });
    expect((signal as Error & { target: URL }).target.pathname).toBe("/login");
  });

  it("does not classify ordinary errors as redirect signals", () => {
    expect(isClientRedirect(new Error("failed"))).toBe(false);
    expect(isClientRedirect(null)).toBe(false);
  });

  it("commits a current internal redirect on the next animation frame", () => {
    window.history.replaceState(null, "", "/account");
    updateDefaultLocation({ pathname: "/account", search: "" });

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

    commitClientRedirect(signal, () => true, { pathname: "/account", search: "" });
    expect(window.location.pathname).toBe("/account");

    frame?.(0);
    expect(window.location.pathname).toBe("/login");
    expect(window.location.search).toBe("?reason=expired");
  });

  it("ignores redirects that are stale or belong to another route location", () => {
    window.history.replaceState(null, "", "/account");
    updateDefaultLocation({ pathname: "/account", search: "" });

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

    commitClientRedirect(signal, () => false, { pathname: "/account", search: "" });
    frame?.(0);
    expect(window.location.pathname).toBe("/account");

    commitClientRedirect(signal, () => true, { pathname: "/other", search: "" });
    frame?.(0);
    expect(window.location.pathname).toBe("/account");
  });
});
