import { afterEach, expect, it } from "vitest";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { Link, isActiveRoute } from "../src/link";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

it("resolves relative links against every segment captured by a catch-all route", () => {
  const history = createMemoryHistory({
    initialEntries: ["/files/manuals/vynn/"],
  });
  const router = createRouter({
    routes: [
      {
        path: "/files/*",
        component: () => <Link href="download">Download</Link>,
      },
    ],
    history,
  });
  const host = document.createElement("div");
  document.body.append(host);

  unmount = renderToDOM(() => <Router router={router} />, host);

  expect(host.querySelector("a")?.getAttribute("href")).toBe(
    "/files/manuals/vynn/download",
  );

  router.dispose();
});

it("treats backslash network-path destinations as external URLs", () => {
  const externalPath = "\\\\example.com\\path";
  const location = { pathname: "/", search: "", hash: "" };

  expect(isActiveRoute(externalPath, location)).toBe(false);

  const router = createRouter({
    routes: [
      {
        path: "/",
        component: () => <Link href={externalPath}>External</Link>,
      },
    ],
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);

  unmount = renderToDOM(() => <Router router={router} />, host);

  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  host.querySelector("a")!.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(false);
  expect(router.state.location.pathname).toBe("/");

  router.dispose();
});
