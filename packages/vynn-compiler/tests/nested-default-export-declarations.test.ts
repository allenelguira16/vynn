import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("nested declarations in default-exported ordinary functions", () => {
  it("transforms block-scoped component declarations and JSX initializers", () => {
    const code = transformVynnOxc(
      `export default function renderPage(show) {
        if (show) {
          function Card(props) {
            return <article>{props.title}</article>;
          }

          const Badge = () => <strong>Badge</strong>;
          const renderCard = () => <Card title="Nested" />;
          const view = <section>{renderCard()}<Badge /></section>;

          return view;
        }

        return null;
      }`,
      "nested-default-renderer.tsx",
    );

    expect(code).toContain("export default function renderPage");
    expect(code).toContain("const Card = _$cmpnt");
    expect(code).toContain("const Badge = _$cmpnt");
    expect(code).toContain("const renderCard =");
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("_$insert");
  });

  it("uses the specialized keyed callback path for a named default export", () => {
    const code = transformVynnOxc(
      `export default function renderRow(item) {
        return <li key={item.id}>{item.name}</li>;
      }

      export function Page() {
        return <ul>{items.map(renderRow)}</ul>;
      }`,
      "default-keyed-row.tsx",
    );

    expect(code).toContain("__vynn_for_default");
    expect(code).toContain("__vynn_key_default");
    expect(code).toContain("_$for");
    expect(code).toContain("item.value.name");
  });

  it("transforms component declarations inside nested conditional blocks", () => {
    const code = transformVynnOxc(
      `export default function createPage(mode) {
        if (mode === "full") {
          if (enabled) {
            function Header() {
              return <header>Header</header>;
            }

            return () => <Header />;
          }
        }

        return () => <main>Fallback</main>;
      }`,
      "nested-conditional-components.tsx",
    );

    expect(code).toContain("const Header = _$cmpnt");
    expect(code).toContain("return () =>");
    expect(code).toContain("Header()");
    expect(code).toContain("_$staticTemplate");
  });
});
