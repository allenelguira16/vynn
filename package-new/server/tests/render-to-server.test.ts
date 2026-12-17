import { describe, expect, it } from "vitest";
import { $state, $store } from "@vynn/reactivity";
import { $attr, $child, $cmpnt, $for, $insert, $template } from "@vynn/render";
import { getRenderHost } from "@vynn/render/internal";
import { NotReadyError, registerResourceCodec } from "@vynn/reactivity/internal";
import { renderToServer, setServerResponseStatus } from "../src";
import { lazy } from "../../vynn/src/lazy";
import { Await } from "../../vynn/src/await";

describe("@vynn/server string rendering", () => {
  it("serializes compiled templates and escapes dynamic text and attributes", async () => {
    const result = await renderToServer(() => {
      const host = getRenderHost();
      host.server?.registerModule("routes/home.tsx");

      const root = $template('<div class="base"><!--$v0--></div>')();
      $attr(root, "title", 'a "quote" & value');
      $insert(root, () => "<hello>", "0");
      return root;
    }, "string");

    expect(result.body).toBe(
      '<div class="base" title="a &quot;quote&quot; &amp; value">&lt;hello&gt;<!--$v0--></div>',
    );
    expect(result.modules).toBeInstanceOf(Set);
    expect(result.modules.has("routes/home.tsx")).toBe(true);
  });

  it("wraps server-rendered keyed rows in a hydration range", async () => {
    const result = await renderToServer(() => {
      const items = [
        { id: 1, name: "Bulbasaur" },
        { id: 2, name: "Ivysaur" },
      ];
      return $for(
        () => items,
        item => {
          const row = $template("<tr><td><!--$v0--></td></tr>")();
          const cell = $child(row);
          $insert(cell, () => item.value.name, "0");
          return row;
        },
        item => item.id,
        true,
        false,
        true,
        true,
      );
    }, "string");

    expect(result.body).toBe(
      "<!--vynn:for:start-->" +
      "<tr><td>Bulbasaur<!--$v0--></td></tr>" +
      "<tr><td>Ivysaur<!--$v0--></td></tr>" +
      "<!--vynn:for:end-->",
    );
  });

  it("uses stable lazy-module resource IDs in async and stream SSR modes", async () => {
    const moduleId = "src/pages/poke-dex-await/page.tsx";
    const expectedResourceID =
      "module:" + encodeURIComponent(moduleId) + ":0.0.2";

    const createApp = () => {
      const Page = $cmpnt(() => {
        $state("https://pokeapi.co/api/v2/pokemon/?offset=1100&limit=20");
        $state(() => "name");
        $state(() => "asc");
        const data = $store(() => Promise.resolve({ label: "Server resolved" }));
        const root = $template("<p><!--$v0--></p>")();
        $insert(root, () => data.label, "0");
        return root;
      });
      const Lazy = lazy(() => Promise.resolve({ default: Page }), undefined, moduleId);
      return () => Lazy({});
    };

    const asyncResult = await renderToServer(createApp(), "string");
    expect(asyncResult.body).toContain("Server resolved");
    expect(asyncResult.body).toContain('"' + expectedResourceID + '":');

    const streamResult = renderToServer(createApp(), "stream");
    const reader = streamResult.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(decoder.decode(next.value));
    }
    const streamedHTML = chunks.join("");
    expect(streamedHTML).toContain("Server resolved");
    expect(streamedHTML).toContain('"' + expectedResourceID + '":');
  });

  it("claims a direct slot anchor before a nested slot with the same ID", async () => {
    const result = await renderToServer(() => {
      const row = $template("<tr><td><!--$v0--></td><!--$v0--></tr>")();
      const secondCell = $template("<td>Second cell</td>")();
      $insert(row, secondCell, "0");
      return row;
    }, "string");

    expect(result.body).toBe(
      "<tr><td><!--$v0--></td><td>Second cell</td><!--$v0--></tr>",
    );
  });

  it("preserves nested static template markup and empty text markers", async () => {
    const result = await renderToServer(() =>
      $template("<main><span>Hello &amp; world</span><!--$0--></main>")(),
    "string");

    expect(result.body).toBe("<main><span>Hello &amp; world</span><!--$0--></main>");
  });

  it("preserves title and textarea RCDATA as text", async () => {
    const result = await renderToServer(() =>
      $template(
        "<main><title>Page <em>title</em> &amp; more</title>" +
        "<textarea>&lt;b&gt;value&lt;/b&gt;</textarea></main>",
      )(),
    "string");

    expect(result.body).toBe(
      "<main><title>Page &lt;em&gt;title&lt;/em&gt; &amp; more</title>" +
      "<textarea>&lt;b&gt;value&lt;/b&gt;</textarea></main>",
    );

    const svg = await renderToServer(() =>
      $template("<svg><title><tspan>SVG title</tspan></title></svg>")(),
    "string");

    expect(svg.body).toBe("<svg><title><tspan>SVG title</tspan></title></svg>");
  });

  it("retries a child after a pending read settles", async () => {
    let ready = false;
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const resultPromise = renderToServer(() => {
      const root = $template("<div><!--$v0--></div>")();
      $insert(root, () => {
        if (!ready) throw new NotReadyError(pending);
        return "Ready";
      }, "0");
      return root;
    }, "string");

    ready = true;
    resolvePending();

    const result = await resultPromise;
    expect(result.body).toBe("<div>Ready<!--$v0--></div>");
  });

  it("rejects unsafe URL schemes during serialization", async () => {
    await expect(renderToServer(() => {
      const root = $template('<a href="javascript:alert(1)"></a>')();
      return root;
    }, "string")).rejects.toThrow(/Unsafe URL scheme/);
  });
});


describe("@vynn/server streaming", () => {

  it("keeps keyed list boundaries inside streamed Await patches", async () => {
    let finish!: (value: { results: Array<{ id: number; name: string }> }) => void;
    const pending = new Promise<{ results: Array<{ id: number; name: string }> }>(resolve => {
      finish = resolve;
    });

    const result = renderToServer(() => {
      const data = $state(() => pending);
      return Await({
        fallback: "Loading PokeDex...",
        children: () => $for(
          () => data.value.results,
          item => {
            const row = $template("<tr><td><!--$v0--></td></tr>")();
            const cell = $child(row);
            $insert(cell, () => item.value.name, "0");
            return row;
          },
          item => item.id,
          true,
          false,
          true,
          true,
        ),
      });
    }, "stream");

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = decoder.decode((await reader.read()).value);
    expect(initial).toContain("Loading PokeDex...");
    expect(initial).not.toContain("vynn:for:start");

    finish({
      results: [
        { id: 1, name: "Bulbasaur" },
        { id: 2, name: "Ivysaur" },
      ],
    });

    const patch = decoder.decode((await reader.read()).value);
    expect(patch).toContain('<template data-patch="0">');
    expect(patch).toContain("<!--vynn:for:start-->");
    expect(patch).toContain("<tr><td>Bulbasaur<!--$v0--></td></tr>");
    expect(patch).toContain("<tr><td>Ivysaur<!--$v0--></td></tr>");
    expect(patch).toContain("<!--vynn:for:end-->");

    const snapshot = decoder.decode((await reader.read()).value);
    expect(snapshot).toContain("window.$AD");
    expect((await reader.read()).done).toBe(true);
  });

  it("emits resource snapshots after streamed child patches settle", async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => {
      finish = resolve;
    });

    const result = renderToServer(() => {
      const state = $state(() => pending);
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => state.value, "0");
      return root;
    }, "stream");

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain("<!--f:0--><!--/f:0-->");

    finish("from stream");
    const patch = await reader.read();
    expect(decoder.decode(patch.value)).toContain(
      '<template data-patch="0">from stream</template>',
    );

    const snapshot = await reader.read();
    expect(decoder.decode(snapshot.value)).toContain(
      'window.$AD={"0.0.0":"from stream"}',
    );

    expect((await reader.read()).done).toBe(true);
  });

  it("waits for pending title text without injecting HTML comment markers", async () => {
    let ready = false;
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const result = renderToServer(() => {
      const host = getRenderHost();
      const title = host.nodes.createElement(
        "title",
        host.namespace.element("title"),
      );
      const children = host.resolveChildren(() => {
        if (!ready) throw new NotReadyError(pending);
        return "Loaded title";
      });

      for (const child of children) host.nodes.insertBefore(title, child, null);
      return title;
    }, "stream");

    const reader = result.body.getReader();
    const firstChunk = reader.read();

    ready = true;
    resolvePending();

    const first = await firstChunk;
    const html = new TextDecoder().decode(first.value);
    expect(html).toBe("<title>Loaded title</title>");
    expect(html).not.toContain("<!--");
    expect((await reader.read()).done).toBe(true);
  });

  it("sends fallback markers first and patches pending children as they resolve", async () => {
    let ready = false;
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const result = renderToServer(() => {
      const root = $template("<section><!--$v0--></section>")();
      $insert(root, () => {
        if (!ready) throw new NotReadyError(pending);
        return "Streamed";
      }, "0");
      return root;
    }, "stream");

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain("<!--f:0--><!--/f:0-->");
    expect(decoder.decode(initial.value)).toContain("window.$AP");

    ready = true;
    resolvePending();

    const patch = await reader.read();
    expect(decoder.decode(patch.value)).toContain('<template data-patch="0">Streamed</template>');
    expect(decoder.decode(patch.value)).toContain("$AP(0)");

    const end = await reader.read();
    expect(end.done).toBe(true);
  });

  it("renders resolved async-boundary children in string mode", async () => {
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const resultPromise = renderToServer(() => {
      const host = getRenderHost();
      if (!host.async) throw new Error("Server async-boundary support is missing.");

      return host.async.createBoundary(
        host.resolveChildren(() => "Loading"),
        () => host.resolveChildren(() => "Resolved"),
        [pending],
      );
    }, "string");

    resolvePending();

    const result = await resultPromise;
    expect(result.body).toBe("Resolved");
  });

  it("streams async-boundary fallback content before patching resolved children", async () => {
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const result = renderToServer(() => {
      const host = getRenderHost();
      if (!host.async) throw new Error("Server async-boundary support is missing.");

      return host.async.createBoundary(
        host.resolveChildren(() => "Loading"),
        () => host.resolveChildren(() => "Resolved"),
        [pending],
      );
    }, "stream");

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = await reader.read();
    const initialHTML = decoder.decode(initial.value);

    expect(initialHTML).toContain("<!--f:0-->Loading<!--/f:0-->");
    expect(initialHTML).not.toContain("Resolved");

    resolvePending();

    const patch = await reader.read();
    const patchHTML = decoder.decode(patch.value);
    expect(patchHTML).toContain('<template data-patch="0">Resolved</template>');
    expect(patchHTML).toContain("$AP(0)");
    expect((await reader.read()).done).toBe(true);
  });

  it("patches a Catch fallback when streamed async children reject", async () => {
    let rejectPending!: (cause: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => {
      rejectPending = reject;
    });

    const result = renderToServer(() => {
      const host = getRenderHost();
      if (!host.async) throw new Error("Server async-boundary support is missing.");

      return host.async.createBoundary(
        host.resolveChildren(() => "Loading"),
        () => {
          throw new Error("resource failed");
        },
        [pending],
        undefined,
        false,
        error => host.resolveChildren(() =>
          "Caught: " + (error as Error).message,
        ),
      );
    }, "stream");

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain("<!--f:0-->Loading<!--/f:0-->");

    rejectPending(new Error("resource promise rejected"));

    const patch = await reader.read();
    const html = decoder.decode(patch.value);
    expect(html).toContain('<template data-patch="0">Caught: resource failed</template>');
    expect(html).toContain("$AP(0)");
    expect((await reader.read()).done).toBe(true);
  });

  it("cancels a pending stream when its request signal aborts", async () => {
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });
    const abort = new AbortController();

    const result = renderToServer(() => {
      const root = $template("<div><!--$v0--></div>")();
      $insert(root, () => {
        throw new NotReadyError(pending);
      }, "0");
      return root;
    }, "stream", { signal: abort.signal });

    const reader = result.body.getReader();
    const initial = await reader.read();
    expect(initial.done).toBe(false);

    abort.abort(new Error("request aborted"));
    await expect(reader.read()).rejects.toThrow("request aborted");
    resolvePending();
  });
});


describe("@vynn/server resource snapshots", () => {
  it("serializes tagged JavaScript values into the hydration payload", async () => {
    const result = await renderToServer(() => {
      const state = $state(() => Promise.resolve({
        createdAt: new Date("2026-11-29T00:00:00.000Z"),
        selected: new Set(["one", "two"]),
        lookup: new Map([["answer", 42]]),
        revision: 12n,
        missing: undefined,
        unsafe: "</script><script>not executable</script>",
      }));
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => state.value.createdAt.toISOString(), "0");
      return root;
    }, "string");

    expect(result.body).toContain('window.$AD={"0.0.0":["$vynn:async","tagged",["object"');
    expect(result.body).toMatch(/\["date",\d+,"2026-11-29T00:00:00\.000Z"\]/);
    expect(result.body).toMatch(/\["set",\d+,\[\["string","one"\],\["string","two"\]\]\]/);
    expect(result.body).toContain('["bigint","12"]');
    expect(result.body).toContain('["undefined"]');
    expect(result.body).toContain("\\u003c/script\\u003e");
    expect(result.body).not.toContain("</script><script>not executable</script>");
  });


  it("serializes application codec values and preserves their repeated references", async () => {
    class UserID {
      constructor(readonly value: string) {}
    }
    const unregister = registerResourceCodec<UserID>({
      tag: "server-user-id",
      test: (value): value is UserID => value instanceof UserID,
      serialize: value => value.value,
      deserialize: value => new UserID(String(value)),
    });

    try {
      const result = await renderToServer(() => {
        const userID = new UserID("user-42");
        const state = $state(() => Promise.resolve({
          primary: userID,
          alias: userID,
        }));
        const root = $template("<main><!--$v0--></main>")();
        $insert(root, () => state.value.primary.value, "0");
        return root;
      }, "string");

      expect(result.body).toContain('["custom",1,"server-user-id",["string","user-42"]]');
      expect(result.body).toContain('["ref",1]');
    } finally {
      unregister();
    }
  });

  it("serializes resolved async state values into the hydration payload", async () => {
    const result = await renderToServer(() => {
      const state = $state(() => Promise.resolve({
        label: "</script><script>unsafe()</script>",
      }));
      const root = $template("<main><!--$v0--></main>")();
      $insert(root, () => state.value.label, "0");
      return root;
    }, "string");

    expect(result.body).toContain(
      "<main>&lt;/script&gt;&lt;script&gt;unsafe()&lt;/script&gt;<!--$v0--></main>",
    );
    expect(result.body).toContain('window.$AD={"0.0.0":{"label":');
    expect(result.body).toContain("\\u003c/script\\u003e");
    expect(result.body).not.toContain("</script><script>unsafe()");
  });
});


describe("@vynn/server response metadata", () => {
  it("keeps response status scoped to the active SSR Owner", async () => {
    const result = await renderToServer(() => {
      expect(setServerResponseStatus(201)).toBe(true);
      return $template("<main>Created</main>")();
    }, "string");

    expect(result.response.status).toBe(201);
    expect(result.response.headers).toBeInstanceOf(Headers);
    expect(result.body).toBe("<main>Created</main>");
  });

  it("returns supplied response headers and nonce with the render result", async () => {
    const result = await renderToServer(
      () => $template("<main>OK</main>")(),
      "string",
      {
        headers: { "x-rendered-by": "vynn" },
        nonce: "ssr-nonce",
      },
    );

    expect(result.response.status).toBe(200);
    expect(result.response.headers.get("x-rendered-by")).toBe("vynn");
    expect(result.response.nonce).toBe("ssr-nonce");
    expect(result.body).toBe("<main>OK</main>");
  });

  it("applies the nonce to streamed patch runtime and patch scripts", async () => {
    let resolvePending!: () => void;
    const pending = new Promise<void>(resolve => {
      resolvePending = resolve;
    });

    const result = renderToServer(() => {
      const host = getRenderHost();
      if (!host.async) throw new Error("Server async-boundary support is missing.");

      return host.async.createBoundary(
        host.resolveChildren(() => "Loading"),
        () => host.resolveChildren(() => "Resolved"),
        [pending],
      );
    }, "stream", { nonce: "ssr-nonce" });

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain('<script nonce="ssr-nonce">');

    resolvePending();

    const patch = await reader.read();
    expect(decoder.decode(patch.value)).toContain('<script nonce="ssr-nonce">');
    expect((await reader.read()).done).toBe(true);
  });

  it("returns false for response status writes outside a render", () => {
    expect(setServerResponseStatus(200)).toBe(false);
  });

  it("validates response status values", () => {
    expect(() => setServerResponseStatus(199)).toThrow(RangeError);
  });
});
