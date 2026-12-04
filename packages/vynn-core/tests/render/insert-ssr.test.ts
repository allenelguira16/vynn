import { afterEach, describe, expect, it, vi } from "vitest";

import { $insert } from "../../src/render/$insert";
import {
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_DEFERRED,
  SSR_TEXT,
} from "../../src/render/resolve-node";
import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import type { JSX } from "../../src/types/jsx";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("render/$insert.ts SSR paths", () => {
  it("inserts resolved SSR children into a server element", () => {
    vi.stubEnv("SSR", true);

    const parent = createSSRNode("div");
    const span = createSSRNode("span");
    span.appendChild(createSSRText("nested"));

    $insert(
      parent as unknown as HTMLDivElement,
      [span, createSSRText("tail")] as unknown as JSX.Element,
    );

    expect(parent.children).toHaveLength(2);
    expect(parent.children[0]).toBe(span);
    expect(parent.children[1]).toBeInstanceOf(SSR_TEXT);
    expect((parent.children[1] as SSR_TEXT).value).toBe("tail");
  });

  it("flattens nested server element text when inserting into a title", () => {
    vi.stubEnv("SSR", true);

    const title = createSSRNode("title");
    const nested = createSSRNode("span");
    nested.appendChild(createSSRText("World"));

    $insert(
      title as unknown as HTMLTitleElement,
      [createSSRText("Hello "), nested] as unknown as JSX.Element,
    );

    expect(title.children).toHaveLength(1);
    expect(title.children[0]).toBeInstanceOf(SSR_TEXT);
    expect((title.children[0] as SSR_TEXT).value).toBe("Hello World");
  });

  it("preserves pending SSR children as deferred nodes", () => {
    vi.stubEnv("SSR", true);

    const parent = createSSRNode("div");
    const promise = Promise.resolve();

    $insert(parent as unknown as HTMLDivElement, () => {
      throw new NotReadyError(promise);
    });

    expect(parent.children).toHaveLength(1);
    expect(parent.children[0]).toBeInstanceOf(SSR_DEFERRED);
  });

  it("rejects SSR children when raw HTML is assigned", () => {
    vi.stubEnv("SSR", true);

    const parent = createSSRNode("div");
    parent.innerHTML = "<strong>raw</strong>";

    expect(() => $insert(
      parent as unknown as HTMLDivElement,
      createSSRText("child") as unknown as JSX.Element,
    )).toThrow(/An element cannot have both the/);
  });
});


it("omits comment nodes when flattening dynamic SSR title content", () => {
  vi.stubEnv("SSR", true);

  const title = createSSRNode("title");

  $insert(
    title as unknown as HTMLTitleElement,
    [createSSRComment("dynamic-slot"), createSSRText("Vynn")] as unknown as JSX.Element,
  );

  expect(title.children).toHaveLength(1);
  expect(title.children[0]).toBeInstanceOf(SSR_TEXT);
  expect((title.children[0] as SSR_TEXT).value).toBe("Vynn");
});
