import { describe, expect, it } from "vitest";
import {
  createSSRAsync,
  createSSRComment,
  createSSRErrorBoundary,
  createSSRNode,
  createSSRText,
  resolveSSRNodes
} from "../src/server/nodes";
import { renderNodes } from "../src/server/serialize";

describe("server node renderer", () => {
  it("serializes nested elements, escaped attributes, raw text and comments", async () => {
    const main = createSSRNode("main");
    main.attributes.class = "content";
    const heading = createSSRNode("h1");
    heading.appendChild(createSSRText("<Vynn & Vynn>"));
    const empty = createSSRText("");
    main.appendChild(heading);
    main.appendChild(empty);
    main.appendChild(createSSRComment("hydration-slot"));

    await expect(renderNodes([main])).resolves.toBe(
      '<main class="content"><h1>&lt;Vynn &amp; Vynn&gt;</h1><!--$0--><!--hydration-slot--></main>'
    );
  });

  it("moves same-parent children correctly during replaceChild", () => {
    const parent = createSSRNode("main");
    const first = createSSRNode("first");
    const second = createSSRNode("second");
    const replacement = createSSRNode("replacement");

    parent.appendChild(first);
    parent.appendChild(second);
    parent.appendChild(replacement);

    expect(parent.replaceChild(first, replacement)).toBe(replacement);
    expect(parent.children).toEqual([second, first]);
    expect(replacement.parent).toBeNull();
    expect(first.parent).toBe(parent);
    expect(second.parent).toBe(parent);
  });

  it("treats replacing a node with itself as a no-op", () => {
    const parent = createSSRNode("main");
    const child = createSSRNode("child");
    parent.appendChild(child);

    expect(parent.replaceChild(child, child)).toBe(child);
    expect(parent.children).toEqual([child]);
    expect(child.parent).toBe(parent);
  });

  it("rejects cycles in the server node tree", () => {
    const parent = createSSRNode("main");
    const child = createSSRNode("section");
    parent.appendChild(child);

    expect(() => child.appendChild(parent)).toThrow(/cycle/);
  });

  it("serializes safe void elements and rejects children on void elements", async () => {
    const image = createSSRNode("img");
    image.attributes.alt = "A & B";
    await expect(renderNodes([image])).resolves.toBe('<img alt="A &amp; B">');

    const invalid = createSSRNode("input");
    invalid.appendChild(createSSRText("child"));
    await expect(renderNodes([invalid])).rejects.toThrow(/void element/);
  });

  it("waits for async nodes and retries the child expression", async () => {
    let finish!: () => void;
    let attempts = 0;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const asyncNode = createSSRAsync(
      () => [createSSRText("loading")],
      () => {
        attempts++;
        if (attempts === 1) return [createSSRText("ready")];
        return [createSSRText("ready again")];
      },
      [pending]
    );

    const output = renderNodes([asyncNode]);
    finish();
    await expect(output).resolves.toBe("ready");
    expect(attempts).toBe(1);
  });

  it("renders an error boundary fallback after descendant rendering fails", async () => {
    const boundary = createSSRErrorBoundary(
      () => { throw new Error("render failed"); },
      error => [createSSRText("fallback:" + error.message)]
    );

    await expect(renderNodes([boundary])).resolves.toBe("fallback:render failed");
  });

  it("catches errors raised while an async server child is rendering", async () => {
    const boundary = createSSRErrorBoundary(
      () => [
        createSSRAsync(
          () => [createSSRText("loading")],
          () => { throw new Error("async child failed"); },
          [Promise.resolve()]
        )
      ],
      error => [createSSRText("recovered:" + error.message)]
    );

    await expect(renderNodes([boundary])).resolves.toBe("recovered:async child failed");
  });

  it("resolves primitive and nested array values into server nodes", async () => {
    const nodes = resolveSSRNodes(["one", 2, [3n, false, createSSRComment("slot")]]);
    await expect(renderNodes(nodes)).resolves.toBe("one<!--/-->2<!--/-->3<!--slot-->");
  });
});
