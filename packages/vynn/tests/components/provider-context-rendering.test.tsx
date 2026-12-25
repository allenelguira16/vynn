// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $store } from "@vynn/reactivity";
import { createContext } from "../../src/components/provider-context";
import type { JSX } from "../../src/types/jsx";

const [NameProvider, useNameContext] = createContext<{ name: string }>();

function Form({
  initialName,
  children,
}: {
  initialName: string;
  children: JSX.Element;
}) {
  const state = $store(() => ({ name: initialName }));

  return (
    <NameProvider value={state}>
      {children}
    </NameProvider>
  );
}

function Wrapper({ children }: { children: JSX.Element }) {
  return (
    <>
      <div>Wrapper</div>
      {children}
    </>
  );
}

function Input() {
  const form = useNameContext();

  return (
    <label>
      <span>{form.name}</span>
      <input
        name="name"
        value={form.name}
        onInput={(event: Event) => {
          form.name = (event.currentTarget as HTMLInputElement).value;
        }}
      />
    </label>
  );
}

function Contexts() {
  return (
    <main>
      <Form initialName="First">
        <Input />
      </Form>
      <Form initialName="Second">
        <Wrapper>
          <Input />
        </Wrapper>
      </Form>
    </main>
  );
}

describe("compiled component children and context propagation", () => {
  it("evaluates children inside the receiving provider scope and isolates sibling providers", () => {
    const host = document.createElement("div");
    const unmount = renderToDOM(Contexts, host);

    const inputs = [...host.querySelectorAll<HTMLInputElement>("input")];
    const labels = [...host.querySelectorAll("label")];

    expect(inputs).toHaveLength(2);
    expect(inputs.map((input) => input.value)).toEqual(["First", "Second"]);
    expect(labels.map((label) => label.querySelector("span")?.textContent)).toEqual([
      "First",
      "Second",
    ]);
    expect(host.textContent).toContain("Wrapper");

    inputs[0]!.value = "Updated first";
    inputs[0]!.dispatchEvent(new Event("input", { bubbles: true }));

    expect(inputs.map((input) => input.value)).toEqual([
      "Updated first",
      "Second",
    ]);
    expect(labels.map((label) => label.querySelector("span")?.textContent)).toEqual([
      "Updated first",
      "Second",
    ]);

    inputs[1]!.value = "Updated second";
    inputs[1]!.dispatchEvent(new Event("input", { bubbles: true }));

    expect(inputs.map((input) => input.value)).toEqual([
      "Updated first",
      "Updated second",
    ]);
    expect(labels.map((label) => label.querySelector("span")?.textContent)).toEqual([
      "Updated first",
      "Updated second",
    ]);

    unmount();
    expect(host.childNodes).toHaveLength(0);
  });
});
