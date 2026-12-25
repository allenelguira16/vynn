import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { ParserFallbackControls } from "./parser-fallback.fixture";

describe("parser-sensitive fallback SSR", () => {
  it("renders textarea and option children as browser-safe text", async () => {
    const result = await renderToServer(
      () => <ParserFallbackControls value={createStateValue("First")} />,
      "string",
    );

    expect(result.body).toContain("<textarea>First</textarea>");
    expect(result.body).toContain('<option value="First" selected="">First</option>');
    expect(result.body).toContain("<pre>\nFirst</pre>");
    expect(result.body).toContain('<style>:root { --vynn-label: "First"; }</style>');
  });
});
