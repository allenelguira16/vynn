import { describe, expect, it } from "vitest";
import { parseVynnSource } from "@vynn-next/compiler";
import {
  applySSRResponseMetadata,
  getVynnSSRMode,
  instrumentLazyModuleIds,
  shouldHandleSSRDocumentRequest,
  transformVynnModuleForTarget,
  vynn
} from "../src";


function countNodeType(root: unknown, expectedType: string): number {
  let count = 0;
  const visited = new WeakSet<object>();

  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }

    const node = value as Record<string, unknown>;
    if (node.type === expectedType) count++;

    for (const [key, child] of Object.entries(node)) {
      if (key === "parent" || key === "loc" || key === "range" || key === "comments" || key === "tokens") {
        continue;
      }
      visit(child);
    }
  };

  visit(root);
  return count;
}

describe("next Vite plugin", () => {
  it("defaults to CSR and accepts explicit SSR rendering modes", () => {
    expect(getVynnSSRMode()).toBe(false);
    expect(getVynnSSRMode({ ssr: false })).toBe(false);
    expect(getVynnSSRMode({ ssr: "string" })).toBe("string");
    expect(getVynnSSRMode({ ssr: "stream" })).toBe("stream");
  });

  it("routes direct nested HTML requests through the SSR entry", () => {
    expect(shouldHandleSSRDocumentRequest({
      url: "/",
      method: "GET",
      headers: { accept: "text/html" }
    })).toBe(true);
    expect(shouldHandleSSRDocumentRequest({
      url: "/users/42?tab=posts",
      method: "GET",
      headers: { accept: "text/html,application/xhtml+xml" }
    })).toBe(true);
    expect(shouldHandleSSRDocumentRequest({
      url: "/users/42",
      method: "HEAD",
      headers: { accept: "text/html" }
    })).toBe(true);
    expect(shouldHandleSSRDocumentRequest({
      url: "/@vite/client",
      method: "GET",
      headers: { accept: "text/html" }
    })).toBe(false);
    expect(shouldHandleSSRDocumentRequest({
      url: "/@id/virtual-module",
      method: "GET",
      headers: { accept: "text/html" }
    })).toBe(false);
    expect(shouldHandleSSRDocumentRequest({
      url: "/__vynn/server-function",
      method: "GET",
      headers: { accept: "text/html" }
    })).toBe(false);
    expect(shouldHandleSSRDocumentRequest({
      url: "/users/42",
      method: "POST",
      headers: { accept: "text/html" }
    })).toBe(false);
    expect(shouldHandleSSRDocumentRequest({
      url: "/users/42",
      method: "GET",
      headers: { accept: "application/json" }
    })).toBe(false);
  });

  it("forwards SSR status, custom headers, and multiple cookies", () => {
    const applied: Record<string, string | string[]> = {};
    const outgoing = {
      statusCode: 0,
      setHeader(name: string, value: string | number | readonly string[]) {
        applied[name.toLowerCase()] = typeof value === "number" ? String(value) :
          Array.isArray(value) ? [...value] : String(value);
      }
    };
    const headers = new Headers({
      "x-route-id": "users.show",
      "cache-control": "private, no-store"
    });
    headers.append("set-cookie", "session=abc; HttpOnly");
    headers.append("set-cookie", "theme=dark; Path=/");

    applySSRResponseMetadata(outgoing, {
      status: 404,
      headers,
      cookies: ["flash=missing; Path=/"]
    });

    expect(outgoing.statusCode).toBe(404);
    expect(applied["content-type"]).toBe("text/html; charset=utf-8");
    expect(applied["cache-control"]).toBe("private, no-store");
    expect(applied["x-route-id"]).toBe("users.show");
    expect(applied["set-cookie"]).toEqual([
      "session=abc; HttpOnly",
      "theme=dark; Path=/",
      "flash=missing; Path=/"
    ]);
  });

  it("keeps default document headers when no route metadata is returned", () => {
    const applied: Record<string, string | string[]> = {};
    const outgoing = {
      statusCode: 0,
      setHeader(name: string, value: string | number | readonly string[]) {
        applied[name.toLowerCase()] = Array.isArray(value) ? [...value] : String(value);
      }
    };

    applySSRResponseMetadata(outgoing);
    expect(outgoing.statusCode).toBe(200);
    expect(applied["content-type"]).toBe("text/html; charset=utf-8");
    expect(applied["cache-control"]).toBe("no-store");
  });

  it("does not emit server code when SSR is disabled", () => {
    const source = "export function App(props) { return <button>{props.label}</button> }";
    expect(transformVynnModuleForTarget(source, "/src/App.tsx", true)).toBeNull();
  });

  it("enables the shared SSR transform for string rendering", () => {
    const source = "export function App(props) { return <button>{props.label}</button> }";
    const transformed = transformVynnModuleForTarget(source, "/src/App.tsx", true, { ssr: "string" });
    expect(transformed).toContain('from "@vynn-next/server"');
    expect(transformed).toContain("(async function*(){");
  });
  it("uses the DOM module transform for client modules", () => {
    const source = "export function App(props) { return <button>{props.label}</button> }";
    const transformed = transformVynnModuleForTarget(source, "/src/App.tsx", false);

    expect(transformed).toContain('from "@vynn-next/render"');
    expect(transformed).toContain("$.template(");
    expect(transformed).not.toContain("function*");
  });

  it("uses the server generator transform for SSR modules", () => {
    const source = "export function App(props) { return <button>{props.label}</button> }";
    const transformed = transformVynnModuleForTarget(source, "/src/App.tsx", true, { ssr: "stream" });

    expect(transformed).toContain('from "@vynn-next/server"');
    expect(transformed).toContain("(async function*(){");
    expect(transformed).toContain("renderValueToAsyncChunks(props.label)");
  });

  it("ignores dependencies, virtual modules, excluded paths and non-code files", () => {
    const source = "export const value = 1;";
    expect(transformVynnModuleForTarget(source, "/repo/node_modules/example/index.tsx", false)).toBeNull();
    expect(transformVynnModuleForTarget(source, "\0virtual:entry.tsx", false)).toBeNull();
    expect(transformVynnModuleForTarget(source, "/src/App.css", false)).toBeNull();
    expect(transformVynnModuleForTarget(source, "/src/generated.tsx", false, {
      exclude: /generated/
    })).toBeNull();
  });

  it("does not transform JavaScript modules without JSX", () => {
    const source = "export const answer = 42;";
    expect(transformVynnModuleForTarget(source, "/src/math.ts", false)).toBeNull();
  });

  it("attaches resolved module IDs to lazy dynamic imports", async () => {
    const source = [
      'import { lazy as load } from "@vynn-next/render";',
      'const Page = load(() => import("./page"));',
      'const Widget = load(() => import("./widgets"), "Widget");',
      ""
    ].join("\n");

    const transformed = await instrumentLazyModuleIds(
      source,
      "/repo/src/App.tsx",
      "/repo",
      async specifier => ({
        id: specifier === "./page"
          ? "/repo/src/page.tsx"
          : "/repo/src/widgets/index.tsx"
      })
    );

    expect(transformed).toContain(
      'load(() => import("./page"), undefined, "src/page.tsx")'
    );
    expect(transformed).toContain(
      'load(() => import("./widgets"), "Widget", "src/widgets/index.tsx")'
    );
  });

  it("preserves an explicit lazy module ID and ignores ambiguous loaders", async () => {
    const source = [
      'import { lazy } from "@vynn-next/render";',
      'const Page = lazy(() => import("./page"), undefined, "src/custom.tsx");',
      'const Dynamic = lazy(() => condition ? import("./a") : import("./b"));',
      ""
    ].join("\n");

    const transformed = await instrumentLazyModuleIds(
      source,
      "/repo/src/App.tsx",
      "/repo",
      async () => ({ id: "/repo/src/should-not-be-used.tsx" })
    );

    expect(transformed).toBe(source);
  });

  it("returns a Vite plugin that runs before framework JSX transforms", () => {
    const plugin = vynn();
    expect(plugin.name).toBe("vite-plugin-vynn-next");
    expect(plugin.enforce).toBe("pre");
    expect(plugin.transform).toBeTypeOf("function");
  });
  it("compiles client JSX render-prop modules before Vite's JSX dev transform", () => {
    const source = `
      import { Await } from "@vynn-next/render";
      export default function StreamingApp(props) {
        return (
          <main id="streaming-app-root">
            <Await value={props.value} fallback={<span id="stream-fallback">Loading</span>}>
              {({ result }) => (
                <div>
                  <button onClick={props.onResolve}>{result}</button>
                  <span>{props.clicks}</span>
                </div>
              )}
            </Await>
          </main>
        );
      }
    `;
    const transformed = transformVynnModuleForTarget(
      source,
      "/src/streaming-app.client.tsx",
      false
    );

    expect(transformed).not.toBeNull();
    const parsed = parseVynnSource(transformed!, "/src/streaming-app.client.tsx");
    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
    expect(countNodeType(parsed.ast, "JSXFragment")).toBe(0);
    expect(transformed).not.toContain("<Await");
    expect(transformed).not.toContain("jsxDEV");
    expect(transformed).toContain("@vynn-next/render");
  });


  it("resolves render components and context helpers to server implementations only during SSR", () => {
    const source = [
      'import { Await as Loading, Catch, createContext, lazy, Portal, template } from "@vynn-next/render";',
      "export function App() { return <Loading fallback='wait'>ready</Loading>; }",
      ""
    ].join("\n");

    const server = transformVynnModuleForTarget(source, "/src/App.tsx", true, { ssr: "stream" });
    const client = transformVynnModuleForTarget(source, "/src/App.tsx", false);

    expect(server).toContain('import { Await as Loading, Catch, createContext, lazy, Portal } from "@vynn-next/server";');
    expect(server).toContain('import { template } from "@vynn-next/render";');
    expect(client).toContain('import { Await as Loading, Catch, createContext, lazy, Portal, template } from "@vynn-next/render";');
    expect(server).not.toContain('import { Await as Loading, Catch, createContext, lazy, Portal, template } from "@vynn-next/render";');
  });

  it("resolves router Link to its server counterpart only during SSR", () => {
    const source = [
      'import { Link, Router, $params } from "@vynn-new/router";',
      'export function App() { return <Link href="/about">About</Link>; }',
      ""
    ].join("\n");

    const server = transformVynnModuleForTarget(
      source,
      "/src/App.tsx",
      true,
      { ssr: "stream" }
    );
    const client = transformVynnModuleForTarget(source, "/src/App.tsx", false);

    // Server-only UI components are moved to the server entry while
    // router helpers used by client-side code remain on the shared entry.
    expect(server).toContain('import { $params } from "@vynn-new/router";');
    expect(server).toContain('import { Link, Router } from "@vynn-new/router/server";');
    expect(client).toContain('import { Link, Router, $params } from "@vynn-new/router";');
    expect(client).not.toContain("@vynn-new/router/server");
  });


  it("resolves redirect to its HTTP response implementation only during SSR", () => {
    const source = [
      'import { redirect, Link } from "@vynn-new/router";',
      'export function App() { return <Link href="/login">Login</Link>; }',
      ""
    ].join("\n");

    const server = transformVynnModuleForTarget(
      source,
      "/src/App.tsx",
      true,
      { ssr: "stream" }
    );
    const client = transformVynnModuleForTarget(source, "/src/App.tsx", false);

    expect(server).toContain('import { redirect, Link } from "@vynn-new/router/server";');
    expect(client).toContain('import { redirect, Link } from "@vynn-new/router";');
    expect(client).not.toContain("@vynn-new/router/server");
  });

  it("resolves Router and RouteOutlet to the server route renderer during SSR", () => {
    const source = [
      'import { Router, RouteOutlet, createRouter } from "@vynn-new/router";',
      "export function App() { return <Router routes={[]} />; }",
      ""
    ].join("\n");

    const server = transformVynnModuleForTarget(
      source,
      "/src/App.tsx",
      true,
      { ssr: "stream" }
    );
    const client = transformVynnModuleForTarget(source, "/src/App.tsx", false);

    expect(server).toContain('import { createRouter } from "@vynn-new/router";');
    expect(server).toContain('import { Router, RouteOutlet } from "@vynn-new/router/server";');
    expect(client).toContain('import { Router, RouteOutlet, createRouter } from "@vynn-new/router";');
    expect(client).not.toContain("@vynn-new/router/server");
  });
});
