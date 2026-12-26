import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX component props", () => {
  it("forwards a destructured children prop without adding another reactive region", () => {
    const code = transformVynnOxc(
      `function Form({ children }) {
        return <Provider>{children}</Provider>;
      }`,
      "forwarded-children.tsx",
    );

    expect(code).toMatch(/get children\(\)\s*\{\s*return [A-Za-z_$][\w$]*\.children;\s*\}/);
    expect(code).not.toMatch(/return _\$region\(\(\) => [A-Za-z_$][\w$]*\.children\)/);
  });

  it("forwards props.children directly without adding a caller-side region", () => {
    const code = transformVynnOxc(
      `function Form(props) {
        return <Provider>{props.children}</Provider>;
      }`,
      "forwarded-member-children.tsx",
    );

    expect(code).not.toContain("_$region");
    expect(code).toContain("props.children");
  });

  it("does not wrap a scalar passed through nested component props", () => {
    const code = transformVynnOxc(
      `function Layout() {
        return <Portal><Template title="Portal">{name.firstName}</Template></Portal>;
      }`,
      "nested-component-prop.tsx",
    );

    expect(code).not.toContain("_$region");
    expect(code).toContain("name.firstName");
  });

  it("keeps conditional children behind a conditional boundary", () => {
    const code = transformVynnOxc(
      `function Form({ children, enabled }) {
        return <Provider>{enabled ? children : null}</Provider>;
      }`,
      "conditional-children.tsx",
    );

    expect(code).toContain("_$region");
    expect(code).toContain("props.enabled ? props.children : null");
  });

  it("forwards ordinary scalar child expressions without a caller-side region", () => {
    const code = transformVynnOxc(
      `function Form({ value }) {
        return <Provider>{value}</Provider>;
      }`,
      "scalar-component-child.tsx",
    );

    expect(code).not.toContain("_$region");
    expect(code).toContain("props.value");
  });

  it("lets a consuming component handle children forwarded by a named map callback", () => {
    const code = transformVynnOxc(
      `function renderItem({ children }) {
        return <Provider>{children}</Provider>;
      }
      function Page() {
        return <>{items.map(renderItem)}</>;
      }`,
      "map-callback-children.tsx",
    );

    expect(code).not.toContain("_$region");
    expect(code).toContain("children");
  });

  it("rewrites simple destructured props to lazy component accessors", () => {
    const code = transformVynnOxc(
      `function Card({ title, count }) {
        return <article><h1>{title}</h1><p>{count}</p></article>;
      }`,
      "card.tsx",
    );

    expect(code).toContain("function Card(props)");
    expect(code).toContain("props.title");
    expect(code).toContain("props.count");
    expect(code).not.toContain("() => title");
  });

  it("supports renamed properties in the component parameter", () => {
    const code = transformVynnOxc(
      `function Card({ title: heading, subtitle: description }) {
        return <section><h1>{heading}</h1><p>{description}</p></section>;
      }`,
      "renamed-props.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain("props.subtitle");
    expect(code).not.toContain("() => heading");
    expect(code).not.toContain("() => description");
  });

  it("supports nested object patterns", () => {
    const code = transformVynnOxc(
      `function Profile({ user: { name, address: { city } } }) {
        return <p>{name} lives in {city}</p>;
      }`,
      "nested-props.tsx",
    );

    expect(code).toContain("props.user.name");
    expect(code).toContain("props.user.address.city");
  });

  it("supports computed property names", () => {
    const code = transformVynnOxc(
      `function Field({ [fieldName]: value }) {
        return <input value={value} />;
      }`,
      "computed-props.tsx",
    );

    expect(code).toContain("props[_propKey]");
    expect(code).toContain("const _propKey = fieldName");
  });

  it("caches default values and only reads them when needed", () => {
    const code = transformVynnOxc(
      `function Greeting({ name = "Guest" }) {
        return <p>Hello {name}</p>;
      }`,
      "default-props.tsx",
    );

    expect(code).toContain("$cache");
    expect(code).toContain("props.name");
    expect(code).toContain('"Guest"');
    expect(code).toContain("getName");
  });

  it("resolves defaults in nested property paths", () => {
    const code = transformVynnOxc(
      `function Profile({ user: { name = "Anonymous" } }) {
        return <p>{name}</p>;
      }`,
      "nested-default-props.tsx",
    );

    expect(code).toContain("$cache");
    expect(code).toContain("props.user");
    expect(code).toContain('"Anonymous"');
    expect(code).toContain("getName");
  });

  it("preserves default expressions that refer to other destructured bindings", () => {
    const code = transformVynnOxc(
      `function Greeting({ firstName, displayName = firstName }) {
        return <p>{displayName}</p>;
      }`,
      "referenced-default.tsx",
    );

    expect(code).toContain("props.firstName");
    expect(code).toContain("props.displayName");
    expect(code).toContain("$cache");
  });

  it("supports a default props object on the component parameter", () => {
    const code = transformVynnOxc(
      `function Greeting({ name } = defaults) {
        return <p>{name}</p>;
      }`,
      "default-object.tsx",
    );

    expect(code).toContain("function Greeting(props = defaults)");
    expect(code).toContain("props.name");
  });

  it("supports object rest props while excluding already destructured keys", () => {
    const code = transformVynnOxc(
      `function Button({ id, title, ...attributes }) {
        return <button id={id} title={title} {...attributes} />;
      }`,
      "rest-props.tsx",
    );

    expect(code).toContain("props.id");
    expect(code).toContain("props.title");
    expect(code).toContain("$cache");
    expect(code).toContain("_$spread");
    expect(code).toMatch(/\.\.\.[A-Za-z_$][\\w$]*/);
  });

  it("supports object rest with an aliased property", () => {
    const code = transformVynnOxc(
      `function Button({ id: elementId, ...attributes }) {
        return <button id={elementId} {...attributes} />;
      }`,
      "rest-alias.tsx",
    );

    expect(code).toContain("props.id");
    expect(code).toContain("_$spread");
    expect(code).toMatch(/\.\.\.[A-Za-z_$][\\w$]*/);
  });

  it("rewrites destructured props in expression-bodied arrow components", () => {
    const code = transformVynnOxc(
      "const Greeting = ({ name }) => <p>{name}</p>;",
      "arrow-component.tsx",
    );

    expect(code).toContain("props.name");
    expect(code).toContain("const Greeting");
  });

  it("rewrites destructured props in block-bodied arrow components", () => {
    const code = transformVynnOxc(
      `const Greeting = ({ name }) => {
        const message = \`Hello \${name}\`;
        return <p>{message}</p>;
      };`,
      "arrow-block-component.tsx",
    );

    expect(code).toContain("props.name");
    expect(code).toContain("const message");
  });

  it("keeps written destructured props as local mutable bindings", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        count += 1;
        return <p>{count}</p>;
      }`,
      "written-prop.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("count += 1");
    expect(code).not.toContain("props.count += 1");
  });

  it("keeps incremented destructured props as local mutable bindings", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        count++;
        return <p>{count}</p>;
      }`,
      "updated-prop.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("count++");
    expect(code).not.toContain("props.count++");
  });

  it("does not rewrite a nested function parameter that shadows a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const render = (title) => title.toUpperCase();
        return <p>{title}</p>;
      }`,
      "shadowed-prop.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain("(title) => title.toUpperCase()");
  });

  it("does not rewrite a nested block binding that shadows a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        {
          const title = "local";
          console.log(title);
        }
        return <p>{title}</p>;
      }`,
      "block-shadow.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain('const title = "local"');
    expect(code).toContain("console.log(title)");
  });

  it("preserves function directives before generated prop accessors", () => {
    const code = transformVynnOxc(
      `function Card({ title = "Untitled" }) {
        "use strict";
        return <h1>{title}</h1>;
      }`,
      "directive-props.tsx",
    );

    expect(code.indexOf('"use strict"')).toBeLessThan(code.indexOf("_$cache(()"));
  });

  it("uses a safe generated name when the source already declares props", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const props = { local: true };
        return <p>{title}{props.local}</p>;
      }`,
      "props-name-collision.tsx",
    );

    expect(code).toContain("_props.title");
    expect(code).toContain("const props =");
  });

  it("keeps unsupported array patterns as native parameter destructuring", () => {
    const code = transformVynnOxc(
      `function Pair([first, second]) {
        return <p>{first} {second}</p>;
      }`,
      "array-pattern.tsx",
    );

    expect(code).toContain("[first, second]");
    expect(code).toContain("first");
    expect(code).toContain("second");
  });

  it("does not rewrite props when another parameter follows the props pattern", () => {
    const code = transformVynnOxc(
      `function Card({ title }, fallback) {
        return <p>{title}{fallback}</p>;
      }`,
      "multiple-parameters.tsx",
    );

    expect(code).toContain("function Card({ title }, fallback)");
    expect(code).toContain("() => title");
  });

  it("keeps prop names local when a function-scoped var shadows the binding", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        function render() {
          var title;
          return title;
        }
        return <p>{title}{render()}</p>;
      }`,
      "var-shadow.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain("var title");
  });
});
