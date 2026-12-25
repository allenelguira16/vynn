// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "@vynn/client";
import { createStateValue, type State } from "@vynn/reactivity";
import type { JSX } from "vynn/jsx-runtime";

function LogicalPage(props: {
  orValue: State<string | boolean>;
  nullishValue: State<string | null | undefined>;
}) {
  return (
    <section>
      <div data-kind="or">
        {(props.orValue.value || <span>OR fallback</span>) as unknown as JSX.Element}
      </div>
      <div data-kind="nullish">
        {props.nullishValue.value ?? <em>Nullish fallback</em>}
      </div>
    </section>
  );
}

describe("compiled JSX logical operators", () => {
  it("preserves native || and ?? operand semantics through reactive updates", async () => {
    const orValue = createStateValue<string | boolean>(false);
    const nullishValue = createStateValue<string | null | undefined>(null);
    const host = document.createElement("div");
    const unmount = renderToDOM(
      () => <LogicalPage orValue={orValue} nullishValue={nullishValue} />,
      host,
    );

    const orRegion = host.querySelector('[data-kind="or"]')!;
    const nullishRegion = host.querySelector('[data-kind="nullish"]')!;

    expect(orRegion.textContent).toBe("OR fallback");
    expect(orRegion.querySelector("span")).not.toBeNull();
    expect(nullishRegion.textContent).toBe("Nullish fallback");
    expect(nullishRegion.querySelector("em")).not.toBeNull();

    orValue.value = "ready";
    nullishValue.value = "";

    await vi.waitFor(() => {
      expect(orRegion.textContent).toBe("ready");
      expect(nullishRegion.textContent).toBe("");
    });
    expect(orRegion.querySelector("span")).toBeNull();
    expect(nullishRegion.querySelector("em")).toBeNull();

    orValue.value = true;
    nullishValue.value = "available";

    await vi.waitFor(() => {
      expect(orRegion.textContent).toBe("");
      expect(nullishRegion.textContent).toBe("available");
    });

    orValue.value = false;
    nullishValue.value = undefined;

    await vi.waitFor(() => {
      expect(orRegion.textContent).toBe("OR fallback");
      expect(nullishRegion.textContent).toBe("Nullish fallback");
    });

    unmount();
    expect(host.childNodes).toHaveLength(0);
  });
});
