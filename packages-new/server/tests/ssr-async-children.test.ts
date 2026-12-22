import { describe, expect, it } from "vitest";
import { renderToAsyncString } from "../src/ssr/async.js";
import { ssrElement, ssrFragment } from "../src/ssr/nodes.js";

describe("nested async SSR children", () => {
  it("streams an async route outlet inside an element child", async () => {
    const routeOutlet: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => (async function* () {
        yield "<h2>";
        await Promise.resolve();
        yield "Nested route";
        yield "</h2>";
      })()
    };

    const html = await renderToAsyncString(
      ssrElement("main", { id: "app" }, [
        ssrElement("header", {}, "Header"),
        ssrElement("section", {}, routeOutlet)
      ])
    );

    expect(html).toBe(
      '<main id="app"><header>Header</header><section><h2>Nested route</h2></section></main>'
    );
  });

  it("resolves Promise children and preserves flush chunks in nested streams", async () => {
    const { SSR_FLUSH } = await import("../src/ssr/async.js");
    const deferred = Promise.resolve({
      [Symbol.asyncIterator]: () => (async function* () {
        yield "<strong>";
        yield "Resolved child";
        yield "</strong>";
        yield SSR_FLUSH;
      })()
    });

    const html = await renderToAsyncString(
      ssrFragment(
        "Before",
        ssrElement("div", {}, deferred),
        "After"
      )
    );

    expect(html).toBe("Before<div><strong>Resolved child</strong></div>After");
  });
});
