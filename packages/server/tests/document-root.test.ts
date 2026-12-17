import { describe, expect, it } from "vitest";
import { $child, $insert, $sibling, $template, type Renderable } from "@vynn/render";
import { renderToServer } from "../src";

function Document(props: { children: Renderable }) {
  const root = $template<Element>(
    '<html lang="en"><head><title>Static title</title>' +
    '<meta name="description" content="Static description"></head>' +
    "<body><!--$vapp--></body></html>",
  )();
  const body = $sibling($child(root));
  $insert(body, () => props.children, "app");
  return root;
}

describe("@vynn/server generic document rendering", () => {
  it("renders the static document shell without an application for CSR", async () => {
    const result = await renderToServer(
      () => Document({ children: null }),
      "string",
    );

    expect(result.body).toBe(
      '<html lang="en"><head><title>Static title</title>' +
      '<meta name="description" content="Static description"></head>' +
      "<body><!--$vapp--></body></html>",
    );
  });

  it("renders the document and application together for SSR", async () => {
    const result = await renderToServer(
      () => Document({
        children: () => $template<Element>("<main>Server application</main>")(),
      }),
      "string",
    );

    expect(result.body).toBe(
      '<html lang="en"><head><title>Static title</title>' +
      '<meta name="description" content="Static description"></head>' +
      "<body><main>Server application</main><!--$vapp--></body></html>",
    );
  });
});
