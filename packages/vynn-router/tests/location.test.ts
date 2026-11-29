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
  updateDefaultLocation({ pathname: "/", search: "" });
});

describe("router location helpers", () => {
  it("parses relative, absolute, and current browser URLs", () => {
    expect(parseLocation("/users/42?tab=activity#bio")).toEqual({
      pathname: "/users/42",
      search: "?tab=activity",
    });

    expect(parseLocation("https://example.test/posts?page=2")).toEqual({
      pathname: "/posts",
      search: "?page=2",
    });

    window.history.replaceState(null, "", "/settings?mode=dark");
    expect(parseLocation()).toEqual({ pathname: "/settings", search: "?mode=dark" });
  });

  it("updates only changed location properties", () => {
    const target = { pathname: "/", search: "" };

    updateLocation(target, { pathname: "/users", search: "?sort=name" });
    expect(target).toEqual({ pathname: "/users", search: "?sort=name" });

    updateLocation(target, { pathname: "/users", search: "?sort=name" });
    expect(target).toEqual({ pathname: "/users", search: "?sort=name" });
  });

  it("exposes the default location through the reactive proxy outside a router", () => {
    updateDefaultLocation({ pathname: "/profile", search: "?tab=posts" });

    expect(currentLocation()).toBe($location);
    expect($location.pathname).toBe("/profile");
    expect($location.search).toBe("?tab=posts");

    $location.pathname = "/settings";
    expect($location.pathname).toBe("/settings");
  });

  it("navigates and replaces browser history when no router is registered", () => {
    const location = { pathname: "/", search: "" };

    navigate("/users?sort=name#top", location);
    expect(window.location.pathname).toBe("/users");
    expect(window.location.search).toBe("?sort=name");
    expect(window.location.hash).toBe("#top");
    expect(location).toEqual({ pathname: "/users", search: "?sort=name" });

    replace("/settings?mode=dark", location);
    expect(window.location.pathname).toBe("/settings");
    expect(window.location.search).toBe("?mode=dark");
    expect(location).toEqual({ pathname: "/settings", search: "?mode=dark" });
  });

  it("keeps the current location unchanged for an identical URL", () => {
    window.history.replaceState(null, "", "/users?tab=posts");
    const location = { pathname: "/users", search: "?tab=posts" };

    navigate("/users?tab=posts", location);

    expect(window.location.pathname).toBe("/users");
    expect(window.location.search).toBe("?tab=posts");
  });

  it("scrolls to a decoded hash target after client navigation", () => {
    const target = document.createElement("div");
    target.id = "profile details";
    target.scrollIntoView = vi.fn();
    document.body.append(target);

    navigate("/profile#profile%20details", { pathname: "/", search: "" });

    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("uses a registered router's navigation methods for its own location", () => {
    const location = { pathname: "/", search: "" };
    const navigation = {
      navigate: vi.fn(),
      replace: vi.fn(),
    };
    const unregister = registerLocationNavigation(location, navigation);

    navigate("/about", location);
    replace("/settings", location);

    expect(navigation.navigate).toHaveBeenCalledWith("/about");
    expect(navigation.replace).toHaveBeenCalledWith("/settings");

    unregister();
  });

  it("removes only the matching navigation registration", () => {
    const location = { pathname: "/", search: "" };
    const first = { navigate: vi.fn(), replace: vi.fn() };
    const second = { navigate: vi.fn(), replace: vi.fn() };
    const unregisterFirst = registerLocationNavigation(location, first);
    const unregisterSecond = registerLocationNavigation(location, second);

    unregisterFirst();
    navigate("/next", location);

    expect(second.navigate).toHaveBeenCalledWith("/next");
    unregisterSecond();
  });
});
