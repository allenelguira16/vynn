import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  $location,
  currentLocation,
  navigate,
  parseLocation,
  registerLocationNavigation,
  replace,
  updateDefaultLocation,
  updateLocation,
} from "../src/location";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  updateDefaultLocation({ pathname: "/", search: "", hash: "" });
});

describe("router location helpers", () => {
  it("parses relative, absolute, and current browser URLs", () => {
    expect(parseLocation("/users/42?tab=activity#bio")).toEqual({
      pathname: "/users/42",
      search: "?tab=activity",
      hash: "#bio",
    });

    expect(parseLocation("https://example.test/posts?page=2")).toEqual({
      pathname: "/posts",
      search: "?page=2",
      hash: "",
    });

    window.history.replaceState(null, "", "/settings?mode=dark#appearance");
    expect(parseLocation()).toEqual({
      pathname: "/settings",
      search: "?mode=dark",
      hash: "#appearance",
    });
  });

  it("updates location pathname, search, and hash", () => {
    const target = { pathname: "/", search: "", hash: "" };
    updateLocation(target, { pathname: "/users", search: "?sort=name", hash: "#profile" });
    expect(target).toEqual({ pathname: "/users", search: "?sort=name", hash: "#profile" });
    updateLocation(target, { pathname: "/users", search: "?sort=name", hash: "#profile" });
    expect(target).toEqual({ pathname: "/users", search: "?sort=name", hash: "#profile" });
  });

  it("exposes the default location through the reactive proxy outside a router", () => {
    updateDefaultLocation({ pathname: "/profile", search: "?tab=posts", hash: "#activity" });
    expect(currentLocation()).toBe($location);
    expect($location.pathname).toBe("/profile");
    expect($location.search).toBe("?tab=posts");
    expect($location.hash).toBe("#activity");
    expect(() => {
      ($location as Record<string, unknown>).pathname = "/settings";
    }).toThrow("Location is read-only");
    navigate("/settings", currentLocation());
    expect($location.pathname).toBe("/settings");
  });

  it("navigates and replaces browser history while synchronizing the complete location", () => {
    const location = { pathname: "/", search: "", hash: "" };
    navigate("/users?sort=name#top", location);
    expect(window.location.pathname).toBe("/users");
    expect(window.location.search).toBe("?sort=name");
    expect(window.location.hash).toBe("#top");
    expect(location).toEqual({ pathname: "/users", search: "?sort=name", hash: "#top" });

    replace("/settings?mode=dark", location);
    expect(window.location.pathname).toBe("/settings");
    expect(window.location.search).toBe("?mode=dark");
    expect(window.location.hash).toBe("");
    expect(location).toEqual({ pathname: "/settings", search: "?mode=dark", hash: "" });
  });

  it("keeps the current location unchanged for an identical URL", () => {
    window.history.replaceState(null, "", "/users?tab=posts#details");
    const location = { pathname: "/users", search: "?tab=posts", hash: "#details" };
    navigate("/users?tab=posts#details", location);
    expect(window.location.pathname).toBe("/users");
    expect(window.location.search).toBe("?tab=posts");
    expect(window.location.hash).toBe("#details");
  });

  it("scrolls to a decoded hash target after client navigation", () => {
    const target = document.createElement("div");
    target.id = "profile details";
    target.scrollIntoView = vi.fn();
    document.body.append(target);
    navigate("/profile#profile%20details", { pathname: "/", search: "", hash: "" });
    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("uses a registered router navigation method for its own location", () => {
    const location = { pathname: "/", search: "", hash: "" };
    const navigation = { navigate: vi.fn(), replace: vi.fn() };
    const unregister = registerLocationNavigation(location, navigation);
    navigate("/about", location);
    replace("/settings", location);
    expect(navigation.navigate).toHaveBeenCalledWith("/about");
    expect(navigation.replace).toHaveBeenCalledWith("/settings");
    unregister();
  });

  it("removes only the matching navigation registration", () => {
    const location = { pathname: "/", search: "", hash: "" };
    const first = { navigate: vi.fn(), replace: vi.fn() };
    const second = { navigate: vi.fn(), replace: vi.fn() };
    const unregisterFirst = registerLocationNavigation(location, first);
    const unregisterSecond = registerLocationNavigation(location, second);
    unregisterFirst();
    navigate("/next", location);
    expect(second.navigate).toHaveBeenCalledWith("/next");
    unregisterSecond();
  });
  it("rejects deleting or redefining fields through the readonly location proxy", () => {
    expect(() => Reflect.deleteProperty($location, "pathname")).toThrow(
      "Location is read-only",
    );
    expect(() => Object.defineProperty($location, "search", { value: "?mode=dark" })).toThrow(
      "Location is read-only",
    );
  });

});
