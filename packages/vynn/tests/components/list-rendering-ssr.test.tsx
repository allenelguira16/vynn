import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue, type State } from "@vynn/reactivity";

type Item = { id: string; label: string };

function List(props: { items: State<Item[]> }) {
  return (
    <ul>
      {props.items.value.map((item, index) => (
        <li key={item.id} data-key={item.id}>
          {item.label}:{index}
        </li>
      ))}
    </ul>
  );
}

describe("compiled keyed JSX lists during SSR", () => {
  it("renders keyed rows in source order without serializing key as an attribute", async () => {
    const items = createStateValue<Item[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);

    const result = await renderToServer(() => <List items={items} />, "string");
    const html = result.body.replace(/<!--[\s\S]*?-->/g, "");

    expect(html).toContain('<li data-key="a">A:0</li>');
    expect(html).toContain('<li data-key="b">B:1</li>');
    expect(html.indexOf('data-key="a"')).toBeLessThan(html.indexOf('data-key="b"'));
    expect(html).not.toContain(' key="a"');
    expect(html).not.toContain(' key="b"');
  });
});
