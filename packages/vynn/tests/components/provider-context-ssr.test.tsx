import { describe, expect, it } from "vitest";

import { $store } from "@vynn/reactivity";
import { createContext } from "../../src/components/provider-context";
import type { JSX } from "../../src/types/jsx";
import { renderToServer } from "@vynn/server";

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
      <input name="name" value={form.name} />
    </label>
  );
}

function Contexts(props: { first: string; second: string }) {
  return (
    <main>
      <Form initialName={props.first}>
        <Input />
      </Form>
      <Form initialName={props.second}>
        <Wrapper>
          <Input />
        </Wrapper>
      </Form>
    </main>
  );
}

describe("compiled context propagation during SSR", () => {
  it("renders nested children inside their provider and isolates concurrent root scopes", async () => {
    const [first, second] = await Promise.all([
      renderToServer(() => Contexts({ first: "First A", second: "Second A" }), "string"),
      renderToServer(() => Contexts({ first: "First B", second: "Second B" }), "string"),
    ]);

    expect(first.body).toContain("<span>First A");
    expect(first.body).toContain('value="First A"');
    expect(first.body).toContain("<span>Second A");
    expect(first.body).toContain('value="Second A"');
    expect(first.body).toContain("<div>Wrapper</div>");

    expect(second.body).toContain("<span>First B");
    expect(second.body).toContain('value="First B"');
    expect(second.body).toContain("<span>Second B");
    expect(second.body).toContain('value="Second B"');

    expect(first.body).not.toContain("First B");
    expect(first.body).not.toContain("Second B");
    expect(second.body).not.toContain("First A");
    expect(second.body).not.toContain("Second A");
  });
});
