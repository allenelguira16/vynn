// @vitest-environment node

import { describe, expect, it } from "vitest";
import { renderToServer } from "vynn/server";
import { Portal } from "vynn";
import type { PropsWithChildren } from "vynn";
import { $params } from "../src/params";
import { toFileRouter } from "../src/file-router";
import type { FileRouteModuleMap, FileRouteModuleMetadata } from "../src/file-router";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route } from "../src/types";

describe("router root-fragment SSR template structure", () => {
  it("renders nested fragment layouts and route components", async () => {
    const FirstContent = () => (
      <>
        <span>First child content</span>
        <i>First extra content</i>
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
                </>
              ),
            },
          ],
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/account/first"] }),
    });

    try {
      const result = await renderToServer(
        () => <Router router={router} />,
        "string",
        new Request("https://app.test/account/first"),
      );
      expect(result.body).toBe("<!--vynn:fragment:start--><header>Account layout</header><main><!--vynn:fragment:start--><h1>First route</h1><!--vynn:fragment:start--><span>First child content</span><i>First extra content</i><!--vynn:fragment:end--><!--$v0--><!--vynn:fragment:end--><!--$v0--></main><footer>Persistent footer</footer><!--$v0--><!--vynn:fragment:end-->");
    } finally {
      router.dispose();
    }
  });

  it("emits the ref-mounted Portal and conditional root-fragment page markup", async () => {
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
                <div data-route-mount ref={mount}>{props.children}</div>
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
            { path: "first", component: () => <Template title="First route">First body</Template> },
          ],
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/account/first"] }),
    });

    try {
      const result = await renderToServer(
        () => <Router router={router} />,
        "string",
        new Request("https://app.test/account/first"),
      );
      expect(result.body).toContain("First route");
      expect(result.body).toContain("First body");
      expect(result.body).toContain("Portal content");
      expect(result.body).toContain("Portal body");
    } finally {
      router.dispose();
    }
  });


  it("renders the old sandbox's file-router layout and dynamic page nesting", async () => {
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
            <Template title="Portal content">Portal body</Template>
          </Portal>
        </>
      );
    };
    const Home = () => (
      <>
        <Template title="Home">Home body</Template>
      </>
    );
    const Params = () => (
      <Template title="Route Params">Page ID: {$params.id}</Template>
    );
    const files: FileRouteModuleMetadata[] = [
      { path: "/src/pages/layout.tsx", kind: "layout", beforeLoad: false, search: false },
      { path: "/src/pages/page.tsx", kind: "page", beforeLoad: false, search: false },
      { path: "/src/pages/params/[id]/page.tsx", kind: "page", beforeLoad: false, search: false },
    ];
    const modules: FileRouteModuleMap = {
      "/src/pages/layout.tsx": async () => ({ default: layout }),
      "/src/pages/page.tsx": async () => ({ default: Home }),
      "/src/pages/params/[id]/page.tsx": async () => ({ default: Params }),
    };
    const routes = toFileRouter("/src/pages", modules, files);
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    try {
      const result = await renderToServer(
        () => <Router router={router} />,
        "string",
        new Request("https://app.test/"),
      );
      expect(result.body).toContain("Home");
      expect(result.body).toContain("Home body");
      expect(result.body).toContain("Portal body");
      expect(result.body).toContain("<!--l:");
    } finally {
      router.dispose();
    }
  });

});
