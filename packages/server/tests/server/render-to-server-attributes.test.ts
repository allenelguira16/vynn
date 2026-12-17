import { describe, expect, it } from "vitest";

import { $attr } from "@vynn/render/internal/render/$attr";
import { createSSRNode } from "@vynn/render/internal/render/resolve-node";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "@vynn/render/internal/types/jsx";

describe("server form-control attribute serialization", () => {
  it("serializes reflected boolean properties and omits the indeterminate property", async () => {
    const result = await renderToServer(() => {
      const root = createSSRNode("main");
      const input = createSSRNode("input");
      const select = createSSRNode("select");
      const video = createSSRNode("video");

      $attr(input as unknown as HTMLInputElement, "indeterminate", true);
      $attr(input as unknown as HTMLInputElement, "required", true);
      $attr(input as unknown as HTMLInputElement, "readOnly", true);
      $attr(select as unknown as HTMLSelectElement, "multiple", true);
      $attr(video as unknown as HTMLVideoElement, "muted", true);

      root.appendChild(input);
      root.appendChild(select);
      root.appendChild(video);

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<main><input required="" readonly=""><select multiple=""></select><video muted=""></video></main>',
    );
    expect(result.body).not.toContain("indeterminate");
  });

  it("omits reflected boolean properties set to false", async () => {
    const result = await renderToServer(() => {
      const input = createSSRNode("input");
      const select = createSSRNode("select");
      const video = createSSRNode("video");

      $attr(input as unknown as HTMLInputElement, "required", false);
      $attr(input as unknown as HTMLInputElement, "readOnly", false);
      $attr(select as unknown as HTMLSelectElement, "multiple", false);
      $attr(video as unknown as HTMLVideoElement, "muted", false);

      const root = createSSRNode("main");
      root.appendChild(input);
      root.appendChild(select);
      root.appendChild(video);

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<main><input><select></select><video></video></main>");
  });
  it("preserves string values for boolean-capable HTML attributes during SSR", async () => {
    const result = await renderToServer(() => {
      const root = createSSRNode("main");
      const anchor = createSSRNode("a");
      const input = createSSRNode("input");
      const div = createSSRNode("div");

      $attr(anchor as unknown as HTMLAnchorElement, "download", "report.pdf");
      $attr(input as unknown as HTMLInputElement, "capture", "environment");
      $attr(div as unknown as HTMLDivElement, "hidden", "until-found");
      $attr(input as unknown as HTMLInputElement, "alpha", false);

      root.appendChild(anchor);
      root.appendChild(input);
      root.appendChild(div);

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<main><a download="report.pdf"></a><input capture="environment"><div hidden="until-found"></div></main>',
    );
  });

});
