import { describe, expect, it } from "vitest";
import { $insert, $template } from "@vynn/render";
import { NotReadyError } from "@vynn/reactivity/internal";
import {
  getCurrentRequestContext,
  getRequestContext,
  renderToServer,
  RequestContextLocals,
  setServerResponseStatus,
} from "../src";

describe("@vynn/server request context", () => {
  it("exposes request and shares response metadata with the render result", async () => {
    const request = new Request("https://app.test/profile?tab=account", {
      headers: { cookie: "session=hello%20world" },
    });
    const result = await renderToServer(() => {
      const context = getRequestContext();
      expect(context.request).toBe(request);
      expect(context.functionId).toBeNull();
      expect(context.cookies.get("session")).toBe("hello world");
      context.locals.set("userId", 42);
      context.response.status = 202;
      context.response.headers.set("x-request-id", "request-42");
      context.cookies.set("session", "refreshed value", {
        httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60,
      });
      return $template("<main>Accepted</main>")();
    }, "string", request);

    expect(result.response.status).toBe(202);
    expect(result.response.headers.get("x-request-id")).toBe("request-42");
    expect(result.response.headers.get("set-cookie")).toContain("session=refreshed%20value");
    expect(result.response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(result.body).toBe("<main>Accepted</main>");
    expect(getCurrentRequestContext()).toBeUndefined();
  });

  it("preserves request context when a pending child is retried", async () => {
    const request = new Request("https://app.test/retry");
    let ready = false;
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => { resolvePending = resolve; });

    const resultPromise = renderToServer(() => {
      const context = getRequestContext();
      context.locals.set("trace", "trace-123");
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => {
        if (!ready) throw new NotReadyError(pending);
        const retryContext = getRequestContext();
        expect(retryContext.request).toBe(request);
        expect(retryContext.locals.get<string>("trace")).toBe("trace-123");
        expect(retryContext.signal).toBe(request.signal);
        retryContext.response.headers.set("x-retried", "yes");
        return "retry completed";
      }, "0");
      return root;
    }, "string", request);

    ready = true;
    resolvePending();
    const result = await resultPromise;
    expect(result.body).toBe("<main>retry completed<!--$v0--></main>");
    expect(result.response.headers.get("x-retried")).toBe("yes");
  });

  it("supports preloaded request locals and an explicit signal", async () => {
    const request = new Request("https://app.test/locals");
    const controller = new AbortController();
    const locals = new RequestContextLocals([["tenant", "north"]]);
    const result = await renderToServer(() => {
      const context = getRequestContext();
      expect(context.locals.get<string>("tenant")).toBe("north");
      expect(context.signal).toBe(controller.signal);
      context.locals.set("loaded", true);
      return $template("<main>Tenant</main>")();
    }, "string", { request, signal: controller.signal, locals });

    expect(result.body).toBe("<main>Tenant</main>");
    expect(locals.get<boolean>("loaded")).toBe(true);
  });

  it("isolates Owner context and response metadata across concurrent SSR streams", async () => {
    const requestA = new Request("https://app.test/alpha");
    const requestB = new Request("https://app.test/bravo");
    let readyA = false;
    let readyB = false;
    let resolveA!: () => void;
    let resolveB!: () => void;
    const pendingA = new Promise<void>(resolve => { resolveA = resolve; });
    const pendingB = new Promise<void>(resolve => { resolveB = resolve; });

    const streamA = renderToServer(() => {
      getRequestContext().locals.set("request-id", "A");
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => {
        if (!readyA) throw new NotReadyError(pendingA);
        const context = getRequestContext();
        const id = context.locals.get<string>("request-id");
        const pathname = new URL(context.request.url).pathname;
        context.response.headers.set("x-ssr-request", pathname);
        return id + ":" + pathname;
      }, "0");
      return root;
    }, "stream", requestA);

    const streamB = renderToServer(() => {
      getRequestContext().locals.set("request-id", "B");
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => {
        if (!readyB) throw new NotReadyError(pendingB);
        const context = getRequestContext();
        const id = context.locals.get<string>("request-id");
        const pathname = new URL(context.request.url).pathname;
        context.response.headers.set("x-ssr-request", pathname);
        return id + ":" + pathname;
      }, "0");
      return root;
    }, "stream", requestB);

    const readerA = streamA.body.getReader();
    const readerB = streamB.body.getReader();
    const decoder = new TextDecoder();
    const [initialA, initialB] = await Promise.all([readerA.read(), readerB.read()]);
    expect(decoder.decode(initialA.value)).toContain("<!--f:0-->");
    expect(decoder.decode(initialB.value)).toContain("<!--f:0-->");

    // Resolve in reverse order to exercise overlapping request continuations.
    readyB = true;
    resolveB();
    const patchB = await readerB.read();
    expect(decoder.decode(patchB.value)).toContain("B:/bravo");
    expect(streamB.response.headers.get("x-ssr-request")).toBe("/bravo");
    expect((await readerB.read()).done).toBe(true);

    readyA = true;
    resolveA();
    const patchA = await readerA.read();
    expect(decoder.decode(patchA.value)).toContain("A:/alpha");
    expect(streamA.response.headers.get("x-ssr-request")).toBe("/alpha");
    expect((await readerA.read()).done).toBe(true);
  });

  it("returns undefined outside request rendering and throws on a required lookup", async () => {
    expect(getCurrentRequestContext()).toBeUndefined();
    expect(() => getRequestContext()).toThrow(/No request context is active/);
    await expect(renderToServer(() => {
      getRequestContext();
      return $template("<main>Missing</main>")();
    }, "string")).rejects.toThrow(/No request context is active/);
  });

  it("shares response status updates with the request context", async () => {
    const request = new Request("https://app.test/not-found");
    const result = await renderToServer(() => {
      const context = getRequestContext();
      expect(setServerResponseStatus(404)).toBe(true);
      expect(context.response.status).toBe(404);
      return $template("<main>Not Found</main>")();
    }, "string", request);
    expect(result.response.status).toBe(404);
  });

  it("validates cookie names and attributes", async () => {
    const request = new Request("https://app.test/cookies");
    await expect(renderToServer(() => {
      getRequestContext().cookies.set("bad;name", "value");
      return $template("<main>Invalid</main>")();
    }, "string", request)).rejects.toThrow(/Invalid cookie name/);
    await expect(renderToServer(() => {
      getRequestContext().cookies.set("session", "value", { path: "/; Secure" });
      return $template("<main>Invalid</main>")();
    }, "string", request)).rejects.toThrow(/Invalid cookie path/);
  });
});
