import { afterEach, describe, expect, it, vi } from "vitest";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { $registerHead } from "../src/render/head-runtime";
import { createSSRAsync, createSSRNode, createSSRText } from "../src/server/nodes";
import { renderToServer } from "../src/server/render-to-server";
import { lazy } from "../src/components/lazy";
import {
  applySSRResponse,
  getSSRRequestContext,
  setSSRResponseStatus
} from "../src/context/ssr-request-context";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("renderToServer", () => {
  it("renders server nodes, returns head markup, and disposes the request owner", async () => {
    let destroyed = false;

    const App = () => {
      onDestroy(() => {
        destroyed = true;
      });

      $registerHead("title", { children: "Server title" });
      const main = createSSRNode("main");
      const heading = createSSRNode("h1");
      heading.appendChild(createSSRText("Hello server"));
      main.appendChild(heading);
      return main;
    };

    const result = await renderToServer(App);

    expect(result.body).toBe("<main><h1>Hello server</h1></main>");
    expect(result.head.render()).toBe('<title data-vynn-head-key="title">Server title</title>');
    expect(result.modules).toBeInstanceOf(Set);
    expect(destroyed).toBe(true);
  });

  it("propagates request context into settled async node callbacks", async () => {
    const request = new Request("https://example.test/profile", {
      headers: {
        "x-request-id": "req-123",
        cookie: "session=hello%20world"
      }
    });

    const App = () => {
      const context = getSSRRequestContext();
      expect(context.request).toBe(request);
      expect(context.signal).toBe(request.signal);
      expect(context.request?.headers.get("x-request-id")).toBe("req-123");
      context.locals.set("theme", "dark");
      context.response.headers.set("x-rendered", "yes");
      expect(context.cookies.get("session")).toBe("hello world");
      context.cookies.set("token", "secret value", {
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        path: "/"
      });
      context.cookies.delete("obsolete", { path: "/" });

      return createSSRAsync(
        () => [createSSRText("loading")],
        () => {
          expect(getSSRRequestContext().locals.get("theme")).toBe("dark");
          setSSRResponseStatus(202);
          return [createSSRText("settled")];
        },
        [Promise.resolve()]
      );
    };

    const result = await renderToServer(App, undefined, {
      request,
      response: { nonce: "request-nonce" }
    });

    expect(result.body).toBe("settled");
    expect(result.response.status).toBe(202);
    expect(result.response.headers.get("x-rendered")).toBe("yes");
    expect(result.response.nonce).toBe("request-nonce");

    const applied = applySSRResponse(new Response(result.body), result.response);
    expect(applied.status).toBe(202);
    expect(applied.headers.get("x-rendered")).toBe("yes");

    const getSetCookie = (applied.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = getSetCookie?.call(applied.headers) ?? [applied.headers.get("set-cookie") ?? ""];
    expect(setCookies.some(cookie => cookie.startsWith("token=secret%20value;"))).toBe(true);
    expect(setCookies.some(cookie => cookie.startsWith("obsolete=;") && cookie.includes("Max-Age=0"))).toBe(true);
  });

  it("preserves an existing Response when SSR does not override its status", async () => {
    const result = await renderToServer(() => createSSRText("server output"));
    const downstream = new Response("downstream output", {
      status: 404,
      headers: {
        "x-downstream": "preserved",
        "set-cookie": "existing=1; Path=/"
      }
    });

    const applied = applySSRResponse(downstream, result.response);
    expect(applied.status).toBe(404);
    expect(await applied.text()).toBe("downstream output");
    expect(applied.headers.get("x-downstream")).toBe("preserved");

    const getSetCookie = (applied.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const cookies = getSetCookie?.call(applied.headers) ?? [applied.headers.get("set-cookie") ?? ""];
    expect(cookies).toContain("existing=1; Path=/");
  });

  it("collects module IDs from lazy components reached during SSR", async () => {
    vi.stubEnv("SSR", true);

    const Lazy = lazy(
      async () => ({
        default: () => {
          const paragraph = createSSRNode("p");
          paragraph.appendChild(createSSRText("Loaded lazy module"));
          return paragraph;
        }
      }),
      "default",
      "routes/settings"
    );

    const result = await renderToServer(Lazy);

    expect(result.body).toBe("<p>Loaded lazy module</p>");
    expect(result.modules).toEqual(new Set(["routes/settings"]));
  });

  it("returns an empty module set for renders without lazy components", async () => {
    const result = await renderToServer(() => createSSRText("static"));
    expect(result.modules).toEqual(new Set());
  });

  it("does not invoke the component when the request is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("already aborted"));
    let invoked = false;

    await expect(
      renderToServer(() => {
        invoked = true;
        return null;
      }, undefined, { signal: controller.signal })
    ).rejects.toThrow("already aborted");

    expect(invoked).toBe(false);
  });

  it("renders title, metadata, and link declarations into the head snapshot", async () => {
    const App = () => {
      $registerHead("title", { children: "Catalog" });
      $registerHead("meta", {
        name: "description",
        content: "A catalog of useful things"
      });
      $registerHead("link", {
        rel: "icon",
        href: "/favicon.svg"
      });

      return createSSRNode("main");
    };

    const result = await renderToServer(App);
    const head = result.head.render();

    expect(head).toContain("<title");
    expect(head).toContain("Catalog</title>");
    expect(head).toContain('name="description"');
    expect(head).toContain('content="A catalog of useful things"');
    expect(head).toContain('rel="icon"');
    expect(head).toContain('href="/favicon.svg"');
  });

  it("escapes text and attributes and separates adjacent server text nodes", async () => {
    const main = createSSRNode("main");
    const paragraph = createSSRNode("p");
    paragraph.attributes.title = '"quoted" & safe';
    paragraph.appendChild(createSSRText("<one>"));
    paragraph.appendChild(createSSRText("&two"));
    main.appendChild(paragraph);
    main.appendChild(createSSRText(""));
    
    const result = await renderToServer(() => main);

    expect(result.body).toBe(
      '<main><p title="&quot;quoted&quot; &amp; safe">&lt;one&gt;<!--/-->&amp;two</p><!--$0--></main>'
    );
  });

  it("aborts while waiting for an async server node", async () => {
    const controller = new AbortController();
    const pending = new Promise<void>(() => {});

    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [pending]
    );

    const rendering = renderToServer(App, undefined, { signal: controller.signal });
    controller.abort(new Error("request aborted"));

    await expect(rendering).rejects.toThrow("request aborted");
  });
});
