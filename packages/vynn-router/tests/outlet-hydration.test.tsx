import { describe, expect, it } from "vitest";
import { Portal } from "vynn";
import type { PropsWithChildren } from "vynn";
import { hydrateToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route } from "../src/types";
import { toFileRouter } from "../src/file-router";
import type { FileRouteModuleMap, FileRouteModuleMetadata } from "../src/file-router";
import { $params } from "../src/params";

describe("router root-fragment hydration", () => {
  it("keeps nested fragment routes navigable after hydrating an SSR layout", () => {
    const FirstContent = () => (
      <>
        <span>First child content</span>
        <i>First extra content</i>
      </>
    );
    const FirstPanel = () => (
      <article>
        <strong>First ordinary element child</strong>
      </article>
    );
    const SecondContent = () => (
      <>
        <span>Second child content</span>
        <i>Second extra content</i>
      </>
    );
    const layout: Route["component"] = (props) => (
      <>
        <header>Account layout</header>
        <main>{props.children}</main>
        <footer>Persistent footer</footer>
      </>
    );
    const router = createRouter({
      routes: [
        {
          path: "/account",
          component: layout,
          children: [
            {
              path: "first",
              component: () => (
                <>
                  <h1>First route</h1>
                  <FirstContent />
                  <FirstPanel />
                </>
              ),
            },
            {
              path: "second",
              component: () => (
                <>
                  <h1>Second route</h1>
                  <SecondContent />
                </>
              ),
            },
          ],
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/account/first"] }),
    });
    const host = document.createElement("div");
    host.innerHTML =
      "<!--vynn:fragment:start-->" +
      "<header>Account layout</header>" +
      "<main>" +
      "<!--vynn:fragment:start--><h1>First route</h1>" +
      "<!--vynn:fragment:start--><span>First child content</span>" +
      "<i>First extra content</i><!--vynn:fragment:end-->" +
      "<!--$v0--><article><strong>First ordinary element child</strong></article>" +
      "<!--vynn:fragment:end--><!--$v0-->" +
      "</main><footer>Persistent footer</footer><!--$v0-->" +
      "<!--vynn:fragment:end-->";
    document.body.append(host);

    const serverHeader = host.querySelector("header");
    const serverMain = host.querySelector("main");
    const serverFooter = host.querySelector("footer");

    const unmount = hydrateToDOM(() => <Router router={router} />, host);

    try {
      expect(host.textContent).toContain("First route");
      expect(host.textContent).toContain("First child content");
      expect(host.textContent).toContain("First ordinary element child");
      expect(host.querySelector("article")).not.toBeNull();
      expect(host.querySelector("header")).toBe(serverHeader);
      expect(host.querySelector("main")).toBe(serverMain);
      expect(host.querySelector("footer")).toBe(serverFooter);

      router.navigate("/account/second");

      expect(host.textContent).toContain("Second route");
      expect(host.textContent).toContain("Second child content");
      expect(host.textContent).not.toContain("First route");
      expect(host.textContent).not.toContain("First child content");
      expect(host.querySelector("header")).toBe(serverHeader);
      expect(host.querySelector("main")).toBe(serverMain);
      expect(host.querySelector("footer")).toBe(serverFooter);

      router.navigate("/account/first");

      expect(host.textContent).toContain("First route");
      expect(host.textContent).toContain("First child content");
      expect(host.textContent).not.toContain("Second route");
    } finally {
      router.dispose();
      unmount();
      host.remove();
    }
  });

  it("hydrates a fragment layout with a ref-mounted Portal and replaces page templates on navigation", async () => {
    type TemplateProps = PropsWithChildren<{ title: string; card?: boolean }>;
    const Template = (props: TemplateProps) => (
      <>
        {props.card && (
          <article>
            <h2>{props.title}</h2>
            {props.children}
          </article>
        )}
        {!props.card && (
          <section>
            <h2>{props.title}</h2>
            {props.children}
          </section>
        )}
      </>
    );

    const layout: Route["component"] = (props) => {
      let mount!: HTMLDivElement;

      return (
        <>
          <div>
            <nav>Account navigation</nav>
            <div>
              <div>
                <div ref={mount} data-route-mount>
                  {props.children}
                </div>
              </div>
            </div>
          </div>
          <Portal mount={mount}>
            <Template title="Portal content">Portal body</Template>
          </Portal>
        </>
      );
    };

    const router = createRouter({
      routes: [
        {
          path: "/account",
          component: layout,
          children: [
            {
              path: "first",
              component: () => <Template title="First route">First body</Template>,
            },
            {
              path: "second",
              component: () => <Template title="Second route">Second body</Template>,
            },
          ],
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/account/first"] }),
    });

    const host = document.createElement("div");
    host.innerHTML = "<!--vynn:fragment:start--><!--vynn:fragment:start--><div><nav>Account navigation</nav><div><div><div data-route-mount=\"true\"><!--vynn:fragment:start--><!--vynn:fragment:start--><!--$v0--><section><h2>First route<!--$v0--></h2>First body<!--$v1--></section><!--$v1--><!--vynn:fragment:end--><!--$v0--><!--vynn:fragment:end--><!--p:0~41--><!--vynn:fragment:start--><!--$v0--><section><h2>Portal content<!--$v0--></h2>Portal body<!--$v1--></section><!--$v1--><!--vynn:fragment:end--><!--/p:0~41--></div></div></div></div><!--$v1--><!--vynn:fragment:end--><!--$v0--><!--vynn:fragment:end-->";

    document.body.append(host);

    const serverMount = host.querySelector("[data-route-mount]")!;
    const serverNavigation = host.querySelector("nav")!;
    const unmount = hydrateToDOM(() => <Router router={router} />, host);

    try {
      expect(host.textContent).toContain("First route");
      expect(host.textContent).toContain("First body");
      expect(host.querySelector("[data-route-mount]")).toBe(serverMount);
      expect(host.querySelector("nav")).toBe(serverNavigation);

      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(serverMount.textContent).toContain("Portal content");
      expect(serverMount.textContent).toContain("Portal body");
      expect(serverMount.textContent?.split("Portal body")).toHaveLength(2);

      router.navigate("/account/second");

      expect(host.textContent).toContain("Second route");
      expect(host.textContent).toContain("Second body");
      expect(host.textContent).not.toContain("First route");
      expect(host.textContent).not.toContain("First body");
      expect(host.querySelector("[data-route-mount]")).toBe(serverMount);
      expect(host.querySelector("nav")).toBe(serverNavigation);
      expect(serverMount.textContent).toContain("Portal content");
      expect(serverMount.textContent).toContain("Portal body");
    } finally {
      router.dispose();
      unmount();
      host.remove();
    }
  });


  it("hydrates file-router lazy ranges and navigates through intermediate dynamic outlets", async () => {
    type TemplateProps = PropsWithChildren<{ title: string; card?: boolean }>;
    const Template = (props: TemplateProps) => (
      <>
        {props.card && (
          <div class="card shadow-sm w-full">
            <div class="card-body">
              <h1 class="card-title text-xl">{props.title}</h1>
              {props.children}
            </div>
          </div>
        )}
        {!props.card && (
          <div class="w-full">
            <h1 class="font-bold text-2xl mb-2">{props.title}</h1>
            {props.children}
          </div>
        )}
      </>
    );

    const layout: Route["component"] = (props) => {
      let mount!: HTMLDivElement;
      return (
        <>
          <div>
            <nav>Account navigation</nav>
            <div>
              <div>
                <div data-route-mount ref={mount}>{props.children}</div>
              </div>
            </div>
          </div>
          <Portal mount={mount}>
            <Template title="Portal">Portal body</Template>
          </Portal>
        </>
      );
    };

    const Home = () => (
      <>
        <Template title="Home">Home body</Template>
      </>
    );
    let paramsRenderCount = 0;
    let paramsModuleLoadCount = 0;
    let paramsElement!: HTMLElement;
    const Params = () => {
      paramsRenderCount++;
      return (
        <article ref={paramsElement}>
          <h1>Route Params</h1>
          <p>Page ID: {$params.id}</p>
        </article>
      );
    };


    const files: FileRouteModuleMetadata[] = [
      { path: "/src/pages/layout.tsx", kind: "layout", beforeLoad: false, search: false },
      { path: "/src/pages/page.tsx", kind: "page", beforeLoad: false, search: false },
      { path: "/src/pages/params/[id]/page.tsx", kind: "page", beforeLoad: false, search: false },
    ];
    const modules: FileRouteModuleMap = {
      "/src/pages/layout.tsx": async () => ({ default: layout }),
      "/src/pages/page.tsx": async () => ({ default: Home }),
      "/src/pages/params/[id]/page.tsx": async () => {
        paramsModuleLoadCount++;
        return { default: Params };
      },
    };
    const routes = toFileRouter("/src/pages", modules, files);
    const rootRoute = routes[0]!;
    const homeRoute = rootRoute.children!.find((route) => route.path === "/")!;
    const paramsRoute = rootRoute.children!.find((route) => route.path === "params")!;
    const idRoute = paramsRoute.children!.find((route) => route.path === ":id")!;
    const paramsPage = idRoute.children!.find((route) => route.path === "/")!;
    paramsPage.component = Params;
    expect(paramsPage.path).toBe("/");

    const preload = (component: Route["component"]) => {
      const preload = (component as Route["component"] & {
        preload?: () => Promise<unknown> | undefined;
      }).preload;
      return preload?.();
    };
    await Promise.all(
      [preload(rootRoute.component), preload(homeRoute.component)]
        .filter((promise): promise is Promise<unknown> => promise !== undefined),
    );

    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    const host = document.createElement("div");
    host.innerHTML = `
<!--vynn:fragment:start--><!--l:0~5--><!--vynn:fragment:start--><div><nav>Account navigation</nav><div><div><div data-route-mount="true"><!--vynn:fragment:start--><!--l:0~9--><!--vynn:fragment:start--><!--vynn:fragment:start--><!--$v0--><div class="w-full"><h1 class="font-bold text-2xl mb-2">Home<!--$v0--></h1>Home body<!--$v1--></div><!--$v1--><!--vynn:fragment:end--><!--$v0--><!--vynn:fragment:end--><!--/l:0~9--><!--$v0--><!--vynn:fragment:end--><!--$v0--><!--p:0~51--><!--vynn:fragment:start--><!--$v0--><div class="w-full"><h1 class="font-bold text-2xl mb-2">Portal content<!--$v0--></h1>Portal body<!--$v1--></div><!--$v1--><!--vynn:fragment:end--><!--/p:0~51--></div></div></div></div><!--$v1--><!--vynn:fragment:end--><!--/l:0~5--><!--$v0--><!--vynn:fragment:end-->
`;

    document.body.append(host);

    const serverMount = host.querySelector("[data-route-mount]")!;
    const serverNavigation = host.querySelector("nav")!;
    const unmount = hydrateToDOM(() => <Router router={router} />, host);

    try {
      expect(host.textContent).toContain("Home");
      expect(host.textContent).toContain("Home body");
      expect(host.querySelector("[data-route-mount]")).toBe(serverMount);
      expect(host.querySelector("nav")).toBe(serverNavigation);

      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(serverMount.textContent).toContain("Portal");
      expect(serverMount.textContent).toContain("Portal body");

      console.log("NAVIGATION_BEGIN", { text: host.textContent });
      router.navigate("/params/1?id=1");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      console.log("NAVIGATION_END", { text: host.textContent, html: host.innerHTML });
      expect(paramsModuleLoadCount).toBe(0);
      expect(paramsRenderCount).toBe(1);
      expect(paramsElement.isConnected).toBe(true);
      expect(host.textContent).toContain("Route Params");
      expect(host.textContent).toContain("Page ID: 1");
      expect(host.textContent).not.toContain("Home body");
      expect(host.querySelector("[data-route-mount]")).toBe(serverMount);
      expect(host.querySelector("nav")).toBe(serverNavigation);
      expect(serverMount.textContent).toContain("Portal");
      expect(serverMount.textContent).toContain("Portal body");
      expect(router.state.navigation.status).toBe("idle");
    } finally {
      router.dispose();
      unmount();
      host.remove();
    }
  });

});
