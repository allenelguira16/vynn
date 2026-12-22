import { afterEach, describe, expect, it } from "vitest";
import { $location, navigate } from "../src/location.js";
import { createMemoryHistory } from "../src/history.js";
import { createRouter } from "../src/create-router.js";
import type { Route } from "../src/types.js";

const component = () => null;
const route = (path: string): Route => ({ path, component });

describe("VRE2 imperative navigation", () => {
  it("keeps the fallback location in sync with browser history", () => {
    window.history.pushState(null, "", "/outside?tab=recent#top");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect($location.pathname).toBe("/outside");
    expect($location.search).toBe("?tab=recent");
    expect($location.hash).toBe("#top");
  });

  it("resolves fallback navigation against an explicitly supplied location", () => {
    navigate("settings", {
      pathname: "/users/42",
      search: "?tab=profile",
      hash: "#section"
    });

    expect(window.location.pathname).toBe("/users/settings");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  it("preserves writable legacy $location assignments", () => {
    const history = createMemoryHistory({
      initialEntries: ["/users/42?tab=profile#top"]
    });
    const router = createRouter({
      history,
      routes: [route("/users/:id"), route("/settings")]
    });

    $location.pathname = "/settings";
    expect(history.location).toBe("/settings?tab=profile#top");

    $location.search = "?tab=activity";
    expect(history.location).toBe("/settings?tab=activity#top");

    $location.hash = "#details";
    expect(history.location).toBe("/settings?tab=activity#details");

    router.dispose();
  });

  it("uses an explicitly supplied location to select the matching router", () => {
    const firstHistory = createMemoryHistory({ initialEntries: ["/first"] });
    const secondHistory = createMemoryHistory({ initialEntries: ["/second"] });
    const first = createRouter({
      history: firstHistory,
      routes: [route("/first"), route("/next")]
    });
    const second = createRouter({
      history: secondHistory,
      routes: [route("/second"), route("/next")]
    });

    navigate("/next", first.state.location);

    expect(firstHistory.location).toBe("/next");
    expect(secondHistory.location).toBe("/second");

    first.dispose();
    second.dispose();
  });
});
