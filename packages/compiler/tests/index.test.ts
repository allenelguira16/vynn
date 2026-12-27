import { generatedPositionFor, originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { describe, expect, it } from "vitest";

import { transformVynnOxc, transformVynnOxcWithMap } from "../src/index.ts";

describe("Vynn JSX compiler", () => {
  it("leaves modules without JSX untouched", () => {
    const source = "export const answer = 42;\n";

    const result = transformVynnOxcWithMap(source, "answer.ts");

    expect(result.code).toBe(source);
    expect(result.map).toBeNull();
  });

  it("infers JSX and TypeScript JSX parsing from the filename", () => {
    const jsx = transformVynnOxc("function Page() { return <main />; }", "view.jsx");
    const tsx = transformVynnOxc("function Page(): JSX.Element { return <main />; }", "view.tsx");

    expect(jsx).toContain("_$staticTemplate");
    expect(tsx).toContain("_$staticTemplate");
  });

  it("allows an explicit parser language override", () => {
    const code = transformVynnOxc(
      "function Page(): JSX.Element { return <main />; }",
      "view.ts",
      { lang: "tsx" },
    );

    expect(code).toContain("_$staticTemplate");
  });

  it("reports parser errors with the source filename and line/column", () => {
    const source = "function broken() {\n  const = 1;\n}";

    expect(() => transformVynnOxc(source, "broken.tsx")).toThrow(
      /Oxc failed to parse broken\.tsx:\n2:\d+:/,
    );
  });

  it("hoists static JSX into a reusable module-level template", () => {
    const code = transformVynnOxc(
      "export function Page() { return <main><h1>Vynn</h1><p>Compiler</p></main>; }",
      "page.tsx",
    );

    expect(code).toContain('from "@vynn/render"');
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("<main><h1>Vynn</h1><p>Compiler</p></main>");
    expect(code.indexOf("const _tmpl")).toBeLessThan(code.indexOf("function Page"));
  });

  it("uses a dynamic template when children need runtime updates", () => {
    const code = transformVynnOxc(
      "function Greeting(props: { name: string }) { return <p>Hello {props.name}</p>; }",
      "greeting.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("_$insert");
    expect(code).toContain("props.name");
    expect(code).toContain("<!--$v0-->");
  });

  it("creates reactive attribute bindings for expression values", () => {
    const code = transformVynnOxc(
      "function Button(props: { label: string; disabled: boolean }) { return <button title={props.label} disabled={props.disabled} />; }",
      "button.tsx",
    );

    expect(code).toContain("_$attr");
    expect(code).toContain('"title"');
    expect(code).toContain('"disabled"');
    expect(code).toContain("props.label");
    expect(code).toContain("props.disabled");
  });

  it("keeps literal and boolean attributes in the static template", () => {
    const code = transformVynnOxc(
      'function Button() { return <button class="primary" disabled aria-label="Save" />; }',
      "button.tsx",
    );

    expect(code).toContain('class=\\"primary\\"');
    expect(code).toContain("disabled");
    expect(code).toContain("aria-label");
  });

  it("lowers event props to runtime listeners", () => {
    const code = transformVynnOxc(
      "function Button() { return <button onClick={save} onDoubleClick={open} />; }",
      "button.tsx",
    );

    expect(code).toContain("_$on");
    expect(code).toContain('"click"');
    expect(code).toContain('"dblclick"');
  });

  it("preserves capture-phase event listeners", () => {
    const code = transformVynnOxc(
      "function Button() { return <button onClickCapture={save} />; }",
      "button.tsx",
    );

    expect(code).toContain("_$on");
    expect(code).toContain('"click"');
    expect(code).toContain("true");
  });

  it("uses a spread binding for dynamic props", () => {
    const code = transformVynnOxc(
      "function Button(props: { attributes: Record<string, unknown> }) { return <button {...props.attributes} />; }",
      "button.tsx",
    );

    expect(code).toContain("_$spread");
    expect(code).toContain("props.attributes");
  });

  it("supports callback and variable refs on host elements", () => {
    const code = transformVynnOxc(
      `function Input() {
        let element;
        return <input ref={element} />;
      }
      function CallbackRef() {
        return <input ref={(element) => console.log(element)} />;
      }`,
      "refs.tsx",
    );

    expect(code).toContain("typeof element");
    expect(code).toContain("console.log");
  });

  it("passes component props and children through lazy getters", () => {
    const code = transformVynnOxc(
      `function Parent(props: { name: string }) {
        return <Card title={props.name} active>
          <strong>Welcome</strong>
        </Card>;
      }`,
      "components.tsx",
    );

    expect(code).toContain("_$mount(Card,");
    expect(code).toContain("get title()");
    expect(code).toContain("get active()");
    expect(code).toContain("get children()");
    expect(code).toContain("props.name");
  });

  it("keeps component definitions plain and mounts component invocations", () => {
    const code = transformVynnOxc(
      `function Card(props) {
        return <article>{props.name}</article>;
      }
      export function Page() {
        return <Card name="Ada" />;
      }`,
      "component-mount.tsx",
    );

    expect(code).toContain("function Card");
    expect(code).toContain("_$mount(Card,");
    expect(code).not.toContain("_$cmpnt");
  });

  it("supports component member expressions", () => {
    const code = transformVynnOxc(
      "function Page() { return <UI.Card />; }",
      "member-component.tsx",
    );

    expect(code).toContain("_$mount(UI.Card,");
  });

  it("lowers fragments without adding a wrapper element", () => {
    const code = transformVynnOxc(
      "function Page() { return <>one <strong>two</strong></>; }",
      "fragment.tsx",
    );

    expect(code).toContain("_$text");
    expect(code).toContain("_$staticTemplate");
    expect(code).not.toContain("<fragment");
  });

  it("lowers logical and conditional JSX branches through the conditional helper", () => {
    const logical = transformVynnOxc(
      "function Page(props: { ready: boolean }) { return <>{props.ready && <Ready />}</>; }",
      "logical.tsx",
    );
    const conditional = transformVynnOxc(
      "function Page(props: { ready: boolean }) { return <>{props.ready ? <Ready /> : <Pending />}</>; }",
      "conditional.tsx",
    );

    expect(logical).toContain("_$if");
    expect(conditional).toContain("_$if");
  });

  it("lowers JSX-producing map callbacks to the list helper", () => {
    const code = transformVynnOxc(
      "function List() { return <>{users.map((user) => <li>{user.name}</li>)}</>; }",
      "list.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("user.value.name");
  });

  it("uses row keys for keyed host lists without emitting a key attribute", () => {
    const code = transformVynnOxc(
      "function List() { return <>{users.map((user) => <li key={user.id}>{user.name}</li>)}</>; }",
      "keyed-list.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("return user.id;");
    expect(code).toContain("user.value.name");
    expect(code).not.toContain('"key"');
    expect(code).not.toContain("key=");
  });

  it("uses positional item accessors for unkeyed list callbacks", () => {
    const code = transformVynnOxc(
      "function List() { return users.map((user) => <li>{user.name}</li>); }",
      "unkeyed-list.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("user.value.name");
    expect(code).not.toContain("return user.id");
  });

  it("rejects conditional roots with keys instead of guessing row identity", () => {
    expect(() =>
      transformVynnOxc(
        "function List() { return users.map((user) => user.active ? <li key={user.id} /> : <li key={user.id} />); }",
        "conditional-key.tsx",
      ),
    ).toThrow(/conditional-key\.tsx:\d+:\d+: .*single JSX element directly returned/);
  });

  it("reports the source location for a list key without a value", () => {
    const source = [
      "function List() {",
      "  return users.map((user) => <li key />);",
      "}",
    ].join("\n");

    expect(() => transformVynnOxc(source, "empty-key.tsx")).toThrow(
      /empty-key\.tsx:2:\d+: .*A list row key must be a string literal or a JSX expression/,
    );
  });

  it("supports named callbacks and creates list companions for exported functions", () => {
    const source = transformVynnOxc(
      `export function renderUser(user) {
        return <li key={user.id}>{user.name}</li>;
      }`,
      "render-user.tsx",
    );

    expect(source).toContain("__vynn_for_renderUser");
    expect(source).toContain("__vynn_key_renderUser");
  });

  it("mounts imported components in inline keyed map callbacks", () => {
    const code = transformVynnOxc(
      `import { MemberCard } from "./member-card";
      export function MemberPage() {
        return <ul>{members.map((member, index) => (
          <MemberCard key={index} id={member.id} name={member.name} />
        ))}</ul>;
      }`,
      "imported-component-index-key.tsx",
    );

    expect(code).toContain("_$mount(MemberCard,");
    // The key selector receives the raw numeric index, unlike reactive row props.
    expect(code).toContain("return index;");
    expect(code).not.toContain('"key"');
  });

  it("creates standard companions for direct component map callbacks", () => {
    const code = transformVynnOxc(
      `export function MemberCard(props) {
        return <li>{props.name}</li>;
      }
      export function List() {
        return <ul>{members.map(MemberCard)}</ul>;
      }`,
      "component-map-callback.tsx",
    );

    expect(code).toContain("__vynn_for_MemberCard");
    expect(code).toContain("__vynn_key_MemberCard");
    expect(code).toContain("_$for(() => members, _MemberCardFor");
    expect(code).not.toContain("_$mount(MemberCard, _$forItemProps(");
    expect(code).not.toContain("_$cmpnt");
  });

  it("resolves imported component map callbacks through standard companions", () => {
    const definition = transformVynnOxc(
      `export function MemberCard(props) {
        return <li>{props.name}</li>;
      }`,
      "member-card.tsx",
    );
    const usage = transformVynnOxc(
      `import { MemberCard as card } from "./member-card";
      export function List() {
        return <ul>{members.map(card)}</ul>;
      }`,
      "member-list.tsx",
    );

    expect(definition).toContain("__vynn_for_MemberCard");
    expect(definition).toContain("__vynn_key_MemberCard");
    expect(definition).not.toContain("_$mount");
    expect(definition).not.toContain("_$forItemProps");
    expect(usage).toContain("__vynn_for_MemberCard as");
    expect(usage).toContain("__vynn_key_MemberCard as");
    expect(usage).toContain("_$for(() => members, _cardFor");
  });

  it("uses standard companions for namespace-imported components", () => {
    const usage = transformVynnOxc(
      `import * as cards from "./member-card";
      export function List() {
        return <ul>{members.map(cards.MemberCard)}</ul>;
      }`,
      "namespace-component-map.tsx",
    );

    expect(usage).toContain("cards.__vynn_for_MemberCard");
    expect(usage).toContain("cards.__vynn_key_MemberCard");
    expect(usage).not.toContain("_$mount(cards.MemberCard");
  });

  it("creates consumer-local adapters for computed namespace component references", () => {
    const usage = transformVynnOxc(
      `import * as cards from "./member-card";
      export function List() {
        return <ul>{members.map(cards["MemberCard"])}</ul>;
      }`,
      "computed-namespace-component-map.tsx",
    );

    expect(usage).toContain("cards.__vynn_for_MemberCard");
    expect(usage).toContain("cards.__vynn_key_MemberCard");
    expect(usage).not.toContain("_$mount(cards[\"MemberCard\"]");
  });

  it("lowers named $for callbacks regardless of identifier casing", () => {
    for (const name of ["someFunction", "SomeFunction", "some_function", "somefunction"]) {
      const code = transformVynnOxc(
        `function ${name}(item) { return <li>{item.name}</li>; }
        function List() { return <ul>{items.map(${name})}</ul>; }`,
        `named-map-${name}.tsx`,
      );

      expect(code).toContain(`function _${name}For`);
      expect(code).toContain(`_$for(() => items, _${name}For`);
      expect(code).not.toContain(`items.map(${name})`);
    }
  });

  it("reuses companions when an imported callback is passed to map", () => {
    const code = transformVynnOxc(
      `import { renderUser as renderRow } from "./render-user";
      export function List() {
        return <>{users.map(renderRow)}</>;
      }`,
      "user-list.tsx",
    );

    expect(code).toContain("__vynn_for_renderUser as");
    expect(code).toContain("__vynn_key_renderUser as");
    expect(code).toContain("_renderRowFor");
  });

  it("keeps reactive indexes for imported keyed callback companions", () => {
    const callback = transformVynnOxc(
      `export function renderUser(user, index) {
        return <li key={user.id}>{index}</li>;
      }`,
      "render-user.tsx",
    );
    const code = transformVynnOxc(
      `import { renderUser } from "./render-user";
      export function List() {
        return <>{users.map(renderUser)}</>;
      }`,
      "user-list-keyed-index.tsx",
    );

    // The importing module uses the current three-argument $for API.
    expect(code).toContain("__vynn_key_renderUser");
    expect(code).toContain("_$for(() => users, _renderUserFor, _renderUserKey)");

    // The companion is compiled in its source module, where the index
    // parameter remains a reactive State rather than a plain map number.
    expect(callback).toContain("__vynn_for_renderUser");
    expect(callback).toContain("function _renderUserFor(user, index)");
    expect(callback).toContain("index.value");
  });
  it("preserves the map callback thisArg", () => {
    const code = transformVynnOxc(
      "function List() { return <>{users.map((user) => <li>{user.name}</li>, context)}</>; }",
      "map-this-arg.tsx",
    );

    expect(code).toContain("context");
    expect(code).toContain("_$for");
  });

  it("avoids collisions with identifiers already used by the source module", () => {
    const code = transformVynnOxc(
      "const _$template = userland; function Page() { return <div>{name}</div>; }",
      "name-collision.tsx",
    );

    expect(code).toContain("_$template1");
    expect(code).toContain("const _$template = userland");
  });

  it("extends an existing runtime import instead of creating a duplicate", () => {
    const code = transformVynnOxc(
      `import { $template as template } from "@vynn/render";
      function Page(props: { name: string }) {
        return <div>{props.name}</div>;
      }`,
      "existing-import.tsx",
    );

    expect(code.match(/from "@vynn\/render"/g)).toHaveLength(1);
    expect(code).toContain("$insert as");
    expect(code).toContain("$template as template");
  });

  it("normalizes SVG attributes and handles foreignObject descendants", () => {
    const code = transformVynnOxc(
      `function Icon() {
        return <svg viewBox="0 0 10 10">
          <path strokeWidth="2" />
          <foreignObject><div className="inside" /></foreignObject>
        </svg>;
      }`,
      "icon.tsx",
    );

    expect(code).toContain("stroke-width");
    expect(code).toContain("foreignObject");
    expect(code).toContain("class");
  });

  it("preserves namespaced attributes", () => {
    const code = transformVynnOxc(
      'function Page() { return <div xml:lang="en" />; }',
      "namespaced-attribute.tsx",
    );

    expect(code).toContain("xml:lang");
  });

  it("keeps metadata in ordinary JSX output without compiler head registration", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <><title>Vynn</title><main>Home</main></>;
      }`,
      "document.tsx",
    );

    expect(code).not.toContain("_$registerHead");
    expect(code).toContain("_$template");
    expect(code).toContain("Vynn");
  });

  it("keeps JSX text whitespace after an inline element", () => {
    const code = transformVynnOxc(
      "function Page() { return <p><strong>Vynn</strong> is a framework.</p>; }",
      "inline-space.tsx",
    );

    expect(code).toContain(" is a framework.");
  });

  it("preserves source comments around JSX transformations", () => {
    const code = transformVynnOxc(
      `// Keep this note
      function Page() {
        return <div>{/* compiler-only note */}Visible</div>;
      }`,
      "comments.tsx",
    );

    expect(code).toContain("Keep this note");
    expect(code).toContain("compiler-only note");
  });

  it("reports the source location for unsupported namespaced JSX tag names", () => {
    const source = [
      "function Page() {",
      "  return <svg:path />;",
      "}",
    ].join("\n");

    expect(() => transformVynnOxc(source, "namespaced.tsx")).toThrow(
      /namespaced\.tsx:2:\d+: .*Vynn does not support namespaced JSX tag names/,
    );
  });

  it("rejects eager module-level JSX but allows JSX inside a function initializer", () => {
    expect(() => transformVynnOxc("const view = <main />;", "module-view.tsx")).toThrow(
      /module-view\.tsx:1:\d+: .*Module-level JSX initializer/,
    );

    expect(() =>
      transformVynnOxc("const createView = () => <main />;", "view-factory.tsx"),
    ).not.toThrow();
  });

  it("keeps eager JSX locals inside a hydration scope", () => {
    const code = transformVynnOxc(
      `function Page(props: { name: string }) {
        const heading = <h1>{props.name}</h1>;
        return <>{heading}</>;
      }`,
      "local-jsx.tsx",
    );

    expect(code).toContain("_$scope");
  });

  it("does not add a render scope around detached JSX inside an effect", () => {
    const code = transformVynnOxc(
      `function Page() {
        $effect(() => console.log(<div>Debug</div>));
        return <main>Page</main>;
      }`,
      "effect-jsx.tsx",
    );

    expect(code).not.toContain("_$scope");
    expect(code).toContain("_$staticTemplate");
  });

  it("returns source maps that trace generated code back to the original source", () => {
    const source = [
      "function renderPage() {",
      '  const title = "Page";',
      "  return <main>{title}</main>;",
      "}",
    ].join("\n");
    const result = transformVynnOxcWithMap(source, "mapped-page.tsx");

    expect(result.code).toContain("_$template");
    expect(result.map).not.toBeNull();
    expect(result.map).toMatchObject({ version: 3 });
    expect(result.map?.sources).toContain("mapped-page.tsx");
    expect(result.map?.sourcesContent).toEqual([source]);

    if (!result.map) throw new Error("Expected the compiler to return a source map.");

    const map = new TraceMap({ ...result.map, version: 3 });
    const generated = generatedPositionFor(map, {
      source: "mapped-page.tsx",
      line: 2,
      column: 8,
    });

    if (generated.line === null || generated.column === null) {
      throw new Error("Expected the original title declaration to have a generated mapping.");
    }

    expect(
      originalPositionFor(map, {
        line: generated.line,
        column: generated.column,
      }),
    ).toMatchObject({
      source: "mapped-page.tsx",
      line: 2,
      column: 8,
    });
  });


  it("exports companions for named callback aliases", () => {
    const code = transformVynnOxc(
      `function renderUser(user) {
        return <li key={user.id}>{user.name}</li>;
      }
      export { renderUser as UserRow, renderUser as ListItem };`,
      "callback-aliases.tsx",
    );

    expect(code).toContain("__vynn_for_UserRow");
    expect(code).toContain("__vynn_for_ListItem");
    expect(code).toContain("__vynn_key_UserRow");
  });

  it("creates companions for a locally declared default export callback", () => {
    const code = transformVynnOxc(
      `const renderUser = (user) => <li>{user.name}</li>;
      export default renderUser;`,
      "default-callback.tsx",
    );

    expect(code).toContain("__vynn_for_default");
    expect(code).toContain("__vynn_key_default");
  });

  it("exports an undefined key selector for an unkeyed callback", () => {
    const code = transformVynnOxc(
      `export function renderUser(user) {
        return <li>{user.name}</li>;
      }`,
      "unkeyed-export.tsx",
    );

    expect(code).toContain("__vynn_for_renderUser");
    expect(code).toContain("__vynn_key_renderUser");
    expect(code).toContain("void 0");
  });

  it("lowers named callbacks used as $for children regardless of their return expression", () => {
    const code = transformVynnOxc(
      `function formatUser(user) {
        return user.name.toUpperCase();
      }
      function Page() {
        return <ul>{users.map(formatUser)}</ul>;
      }`,
      "ordinary-map-callback.tsx",
    );

    expect(code).toContain("_$for(() => users, _formatUserFor");
    expect(code).toContain("function _formatUserFor");
    expect(code).not.toContain("users.map(formatUser)");
  });

  it("does not resolve an imported callback when a function parameter shadows it", () => {
    const code = transformVynnOxc(
      `import { renderUser } from "./users";
      export function Page(renderUser) {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "shadowed-import-callback.tsx",
    );

    expect(code).toContain("users.map(renderUser)");
    expect(code).not.toContain("__vynn_for_renderUser");
  });

  it("uses companion exports through namespace imports", () => {
    const code = transformVynnOxc(
      `import * as rows from "./rows";
      function Page() {
        return <ul>{users.map(rows.renderUser)}</ul>;
      }`,
      "namespace-callback.tsx",
    );

    expect(code).toContain("rows.__vynn_for_renderUser");
    expect(code).toContain("rows.__vynn_key_renderUser");
  });

  it("supports computed callback names on namespace imports", () => {
    const code = transformVynnOxc(
      `import * as rows from "./rows";
      function Page() {
        return <ul>{users.map(rows["renderUser"])}</ul>;
      }`,
      "computed-namespace-callback.tsx",
    );

    expect(code).toContain("rows.__vynn_for_renderUser");
  });

  it("adds companion imports separately when a namespace shares the import declaration", () => {
    const code = transformVynnOxc(
      `import renderUser, * as rows from "./rows";
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "mixed-import-callback.tsx",
    );

    expect(code).toContain("__vynn_for_default");
    expect(code).toContain("__vynn_key_default");
    expect(code).toContain('from "./rows"');
  });

  it("does not rewrite type-only imported callbacks", () => {
    const code = transformVynnOxc(
      `import type { renderUser } from "./rows";
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "type-only-callback.tsx",
    );

    expect(code).toContain("users.map(renderUser)");
    expect(code).not.toContain("__vynn_for_renderUser");
  });

  it("reuses one specialized callback for repeated map calls", () => {
    const code = transformVynnOxc(
      `function renderUser(user) {
        return <li>{user.name}</li>;
      }
      function Page() {
        return <ul>{users.map(renderUser)}{admins.map(renderUser)}</ul>;
      }`,
      "reused-callback.tsx",
    );

    expect(code).toContain("_renderUserFor");
    expect(code.match(/function _renderUserFor/g)).toHaveLength(1);
    expect(code).toContain("users");
    expect(code).toContain("admins");
  });


  it("reuses default-imported callback companions", () => {
    const code = transformVynnOxc(
      `import renderUser from "./render-user";
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "default-imported-callback.tsx",
    );

    expect(code).toContain("__vynn_for_default");
    expect(code).toContain("__vynn_key_default");
    expect(code).toContain("users");
  });

  it("does not rewrite callbacks imported from external packages", () => {
    const code = transformVynnOxc(
      `import renderUser from "ui-kit";
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "external-callback.tsx",
    );

    expect(code).toContain("users.map(renderUser)");
    expect(code).not.toContain("__vynn_for_default");
  });

  it("does not create companions for asynchronous named callbacks", () => {
    const code = transformVynnOxc(
      `async function renderUser(user) {
        return <li>{user.name}</li>;
      }
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "async-named-callback.tsx",
    );

    expect(code).not.toContain("__vynn_for_renderUser");
    expect(code).toContain("users.map(renderUser)");
  });

  it("does not create companions for generator named callbacks", () => {
    const code = transformVynnOxc(
      `function* renderUser(user) {
        yield <li>{user.name}</li>;
      }
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "generator-named-callback.tsx",
    );

    expect(code).not.toContain("__vynn_for_renderUser");
    expect(code).toContain("users.map(renderUser)");
  });

  it("does not specialize named callbacks declared with var", () => {
    const code = transformVynnOxc(
      `var renderUser = (user) => <li>{user.name}</li>;
      function Page() {
        return <ul>{users.map(renderUser)}</ul>;
      }`,
      "var-named-callback.tsx",
    );

    expect(code).not.toContain("__vynn_for_renderUser");
    expect(code).toContain("users.map(renderUser)");
  });

  it("rejects keyed named callbacks with unsupported item parameters", () => {
    expect(() =>
      transformVynnOxc(
        `function renderUser([id, name]) {
          return <li key={id}>{name}</li>;
        }
        function Page() {
          return <ul>{users.map(renderUser)}</ul>;
        }`,
        "unsupported-named-callback-parameter.tsx",
      ),
    ).toThrow(
      /unsupported-named-callback-parameter\.tsx:1:\d+: .*Keyed named callbacks support identifier and object-pattern item parameters/,
    );
  });


  it("keeps named default-exported components as ordinary functions", () => {
    const code = transformVynnOxc(
      `export default function Page() {
        return <main>Home</main>;
      }`,
      "named-default-component.tsx",
    );

    expect(code).toContain("export default function Page");
    expect(code).not.toContain("_$cmpnt");
  });

  it("keeps anonymous default-exported component functions plain", () => {
    const code = transformVynnOxc(
      `export default function () {
        return <main>Home</main>;
      }`,
      "anonymous-default-component.tsx",
    );

    expect(code).toContain("export default function");
    expect(code).not.toContain("_$cmpnt");
    expect(code).toContain("<main>Home</main>");
  });

  it("preserves the arrow form of default-exported arrow components", () => {
    const code = transformVynnOxc(
      "export default () => <main>Home</main>;",
      "default-arrow-component.tsx",
    );

    expect(code).toContain("export default () =>");
    expect(code).not.toContain("export default function");
    expect(code).not.toContain("_$cmpnt");
    expect(code).toContain("<main>Home</main>");
  });

  it("preserves PascalCase component variable arrows without JSX", () => {
    const code = transformVynnOxc(
      "const Input = () => {};",
      "pascalcase-arrow.tsx",
    );

    expect(code).toContain("const Input = () =>");
    expect(code).not.toContain("const Input = function Input");
  });

  it("preserves PascalCase component variable arrows while lowering props and JSX", () => {
    const code = transformVynnOxc(
      "const Card = (props: { title: string }) => <div>{props.title}</div>;",
      "pascalcase-component-arrow.tsx",
    );

    expect(code).toContain("const Card = (");
    expect(code).toContain("=>");
    expect(code).not.toContain("function Card");
    expect(code).toContain("props.title");
    expect(code).toContain("_$template");
  });

  it("transforms JSX inside top-level expression statements", () => {
    const code = transformVynnOxc(
      "render(<main>Ready</main>);",
      "top-level-expression.tsx",
    );

    expect(code).toContain("render(");
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("Ready");
  });

  it("lowers both branches of component if statements", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        if (props.visible) {
          return <main>Visible</main>;
        } else {
          return <aside>Hidden</aside>;
        }
      }`,
      "component-if-else.tsx",
    );

    expect(code).toContain("if (props.visible)");
    expect(code).toContain("return _tmpl()");
    expect(code).toContain("return _tmpl1()");
  });

  it("binds the key selector and named callback to an array map thisArg", () => {
    const code = transformVynnOxc(
      `function renderRow(item) {
        return <li key={item.id}>{item.name}</li>;
      }
      function Page() {
        return <ul>{items.map(renderRow, context)}</ul>;
      }`,
      "named-keyed-callback-this-arg.tsx",
    );

    expect(code.match(/\.bind\(context\)/g)?.length).toBeGreaterThanOrEqual(1);
    expect(code).toContain("$for");
  });

  it("binds imported namespace key selectors only when they are defined", () => {
    const code = transformVynnOxc(
      `import * as rows from "./rows";
      function Page() {
        return <ul>{items.map(rows.renderRow, context)}</ul>;
      }`,
      "namespace-callback-this-arg.tsx",
    );

    expect(code).toContain("!== void 0");
    expect(code).toContain(".bind(context)");
    expect(code).toContain("rows.__vynn_key_renderRow");
  });

  it("does not change source text when no JSX is present", () => {
    const source = "const value = 1;\n// keep formatting\n";

    expect(transformVynnOxc(source, "plain.ts")).toBe(source);
  });
  it("resolves template targets lazily in authored binding order", () => {
    const code = transformVynnOxc(
      `function Page(props: { name: string; title: string }) {
        return (
          <main>
            <h1>{props.name}</h1>
            <button title={props.title}>Save</button>
          </main>
        );
      }`,
      "template-target-order.tsx",
    );

    const insert = code.indexOf("_$insert(");
    const laterTargetLookup = code.lastIndexOf("_$templateTarget(");

    expect(insert).toBeGreaterThan(-1);
    expect(laterTargetLookup).toBeGreaterThan(insert);
  });

  it("passes the deduplicated target path table to the dynamic template factory", () => {
    const code = transformVynnOxc(
      `function Page(props: { name: string; title: string }) {
        return (
          <main>
            <span>{props.name}</span>
            <button title={props.title}>Save</button>
          </main>
        );
      }`,
      "template-target-table.tsx",
    );

    expect(code).toMatch(/_\$template\([\s\S]*?,\s*\[\s*\[\s*\]\s*,\s*\[\s*0\s*\]\s*,\s*\[\s*1\s*\]\s*\]/);
    expect(code).toMatch(/_\$templateTarget\([^,]+,\s*1\)/);
    expect(code).toMatch(/_\$templateTarget\([^,]+,\s*2\)/);
  });

  it("reuses one generated target reference for multiple bindings on one element", () => {
    const code = transformVynnOxc(
      `function Button(props: { title: string; label: string }) {
        return <main><button title={props.title} aria-label={props.label} /></main>;
      }`,
      "shared-template-target.tsx",
    );

    expect(code.match(/_\$templateTarget\(/g)).toHaveLength(1);
    expect(code).toContain("props.title");
    expect(code).toContain("props.label");
  });

});
