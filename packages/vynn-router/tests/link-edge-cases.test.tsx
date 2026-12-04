import { afterEach, expect, it } from "vitest";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { Link } from "../src/link";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

it("resolves a relative destination from the browser location without router context", () => {
  window.history.replaceState(null, "", "/users/42?tab=posts#activity");

  const host = document.createElement("div");
  document.body.append(host);
  unmount = renderToDOM(() => <Link href="settings">Settings</Link>, host);

  const link = host.querySelector("a");

  expect(link?.getAttribute("href")).toBe("/settings");
  expect(link?.textContent).toBe("Settings");
});

it("intercepts same-origin links explicitly targeting the current browsing context", () => {
  const router = createRouter({
    routes: [
      {
        path: "/",
        component: () => <Link href="/settings" target="_SELF">Settings</Link>,
      },
      { path: "/settings", component: () => <p>Settings page</p> },
    ],
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  unmount = renderToDOM(() => <Router router={router} />, host);

  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  host.querySelector("a")!.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
  expect(router.state.location.pathname).toBe("/settings");
  expect(host.textContent).toBe("Settings page");

  router.dispose();
});

it("leaves external URLs and non-HTTP schemes to native browser handling", () => {
  const router = createRouter({
    routes: [
      {
        path: "/",
        component: () => (
          <>
            <Link href="https://example.com/docs">External</Link>
            <Link href="mailto:support@example.com">Email</Link>
            <Link href="tel:+123456789">Telephone</Link>
          </>
        ),
      },
    ],
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  unmount = renderToDOM(() => <Router router={router} />, host);

  const events = Array.from(host.querySelectorAll("a")).map(
    (link) => {
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      link.dispatchEvent(event);
      return event;
    },
  );

  expect(events.every((event) => !event.defaultPrevented)).toBe(true);
  expect(router.state.location.pathname).toBe("/");

  router.dispose();
});
