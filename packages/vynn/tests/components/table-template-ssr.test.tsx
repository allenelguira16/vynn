import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { TableTemplate } from "./table-template.fixture";

describe("browser-normalized table template SSR", () => {
  it("emits the explicit tbody wrapper used by HTML fragment parsing", async () => {
    const result = await renderToServer(
      () => <TableTemplate value={createStateValue("First")} />,
      "string",
    );

    expect(result.body).toContain(
      '<table data-value="First"><tbody><tr><td data-cell="First">First<!--$v0--></td></tr></tbody></table>',
    );
  });
});
