import { describe, expect, it } from "vitest";
import { createContext } from "../src/components/context.js";
import { renderToServer } from "../src/server.js";

describe("VRE2 SSR createContext", () => {
  it("preserves context across deferred async children and nested Providers", async () => {
    const [Provider, useContext] = createContext<string>();
    const result = await renderToServer(() => Provider({
      value: "outer",
      children: {
        [Symbol.asyncIterator]: () => (async function* () {
          await Promise.resolve();
          yield "outer:" + useContext() + "|";

          const nested = Provider({
            value: "inner",
            children: {
              [Symbol.asyncIterator]: () => (async function* () {
                await Promise.resolve();
                yield useContext();
              })()
            }
          });

          for await (const chunk of nested as AsyncIterable<string>) yield chunk;

          await Promise.resolve();
          yield "|outer:" + useContext();
        })()
      }
    }), "string", new Request("https://example.test/context"));

    expect(result.body).toContain("outer:outer|inner|outer:outer");
  });

  it("isolates context values between concurrent server renders", async () => {
    const [Provider, useContext] = createContext<string>();
    const render = (value: string) => renderToServer(() => Provider({
      value,
      children: {
        [Symbol.asyncIterator]: () => (async function* () {
          await Promise.resolve();
          yield useContext();
        })()
      }
    }), "string", new Request("https://example.test/" + value));

    const [first, second] = await Promise.all([render("first"), render("second")]);
    expect(first.body).toContain("first");
    expect(first.body).not.toContain("second");
    expect(second.body).toContain("second");
    expect(second.body).not.toContain("first");
  });

  it("throws when a context is read without a matching Provider", async () => {
    const [, useContext] = createContext<string>();
    await expect(renderToServer(() => useContext() as never, "string"))
      .rejects.toThrow("Context used without wrapping it in its Provider");
  });

  it("keeps context when a Provider receives Promise-valued children", async () => {
    const [Provider, useContext] = createContext<string>();
    const deferred = Promise.resolve({
      [Symbol.asyncIterator]: () => (async function* () {
        await Promise.resolve();
        yield "deferred:" + useContext();
      })()
    });

    const result = await renderToServer(() => Provider({
      value: "promise-scope",
      children: deferred
    }), "string", new Request("https://example.test/deferred"));

    expect(result.body).toContain("deferred:promise-scope");
  });
});
