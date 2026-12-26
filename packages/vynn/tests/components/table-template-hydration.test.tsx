// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { TableTemplate } from "./table-template.fixture";

describe("browser-normalized table template hydration", () => {
  it("claims the parser-inserted tbody and keeps nested target paths aligned", async () => {
    const value = createStateValue("First");
    const host = document.createElement("div");
    host.innerHTML =
      '<table data-value="First">' +
      '<tbody><tr><td data-cell="First">First<!--$v0--></td></tr></tbody>' +
      '</table>';

    const serverTable = host.querySelector("table")!;
    const serverBody = host.querySelector("tbody")!;
    const serverRow = host.querySelector("tr")!;
    const serverCell = host.querySelector("td")!;
    const serverText = serverCell.firstChild as Text;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => <TableTemplate value={value} />,
      host,
    );

    expect(host.querySelector("table")).toBe(serverTable);
    expect(host.querySelector("tbody")).toBe(serverBody);
    expect(host.querySelector("tr")).toBe(serverRow);
    expect(host.querySelector("td")).toBe(serverCell);
    expect(serverCell.firstChild).toBe(serverText);
    expect(serverTable.getAttribute("data-value")).toBe("First");
    expect(serverCell.getAttribute("data-cell")).toBe("First");
    expect(serverCell.textContent).toBe("First");
    expect(warn).not.toHaveBeenCalled();

    value.value = "Second";

    await vi.waitFor(() => {
      expect(serverTable.getAttribute("data-value")).toBe("Second");
      expect(serverCell.getAttribute("data-cell")).toBe("Second");
      expect(serverCell.textContent).toBe("Second");
    });

    expect(serverCell.firstChild).toBe(serverText);
    expect(serverText.data).toBe("Second");

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
    expect(serverTable.parentNode).toBeNull();
  });
});
