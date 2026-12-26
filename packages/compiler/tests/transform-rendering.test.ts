import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX expression and rendering transforms", () => {
  it("does not wrap ordinary expressions inside fragments passed as component children", () => {
    const code = transformVynnOxc(
      `function Form({ value }) {
        return <Provider>
          <>
            <span>Value</span>
            {value}
          </>
        </Provider>;
      }`,
      "component-child-fragment.tsx",
    );

    expect(code).not.toContain("_$region");
    expect(code).toContain("props.value");
  });

  it("keeps conditional expressions inside component child fragments reactive", () => {
    const code = transformVynnOxc(
      `function Form({ value, enabled }) {
        return <Provider>
          <>
            {enabled ? value : null}
          </>
        </Provider>;
      }`,
      "conditional-component-child-fragment.tsx",
    );

    expect(code).toContain("_$region");
    expect(code).toContain("props.enabled ? props.value : null");
  });
  it("places eager JSX template setup directly inside its hydration scope", () => {
    const code = transformVynnOxc(
      `function Input(forms: { name: string }) {
        const nameEl = <div>Name: {forms.name} Hi </div>;
        return nameEl;
      }`,
      "scoped-jsx-initializer.tsx",
    );

    expect(code).toContain("const nameEl = _$scope(() => {");
    expect(code).toContain("const _root = _tmpl();");
    expect(code).toContain("_$insert(_root, () => forms.name");
    expect(code).toContain("_$finishTemplate(_root);");
    expect(code).toContain("return _root;");
    expect(code).not.toContain("_$scope(() => (() =>");
  });

  it("turns arrays containing JSX into identity-based lists", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <section>{[<span>First</span>, <span>Second</span>]}</section>;
      }`,
      "array-children.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("First");
    expect(code).toContain("Second");
  });

  it("keeps spread elements while lowering arrays containing JSX", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <section>{[...items, <span>Last</span>]}</section>;
      }`,
      "array-spread.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("...items");
  });

  it("preserves the native result of logical OR with JSX", () => {
    const code = transformVynnOxc(
      `function Page(props: { fallback: string }) {
        return <div>{props.fallback || <Fallback />}</div>;
      }`,
      "logical-or.tsx",
    );

    expect(code).toContain("_$region");
    expect(code).not.toContain("_$nodes");
    expect(code).toContain("props.fallback");
    expect(code).toContain("Fallback(");
  });

  it("preserves the native result of nullish coalescing with JSX", () => {
    const code = transformVynnOxc(
      `function Page(props: { fallback?: string }) {
        return <div>{props.fallback ?? <Fallback />}</div>;
      }`,
      "nullish.tsx",
    );

    expect(code).toContain("_$region");
    expect(code).toContain("??");
    expect(code).toContain("Fallback(");
  });

  it("lowers logical AND with JSX into a conditional boundary", () => {
    const code = transformVynnOxc(
      `function Page(props: { count: number }) {
        return <div>{props.count && <span>{props.count}</span>}</div>;
      }`,
      "logical-and.tsx",
    );

    expect(code).toContain("_$if");
    expect(code).toContain("props.count");
  });

  it("lowers fragments returned from nested expression callbacks", () => {
    const code = transformVynnOxc(
      `function Page(props: { name: string }) {
        return <div>{() => <><strong>Welcome</strong>{props.name}</>}</div>;
      }`,
      "nested-fragment.tsx",
    );

    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("_$region");
    expect(code).toContain("props.name");
  });

  it("recognizes JSX returned from a block-bodied map callback", () => {
    const code = transformVynnOxc(
      `function Page() {
        return items.map(function (item) {
          if (item.visible) return <li>{item.name}</li>;
          return <li>Hidden</li>;
        });
      }`,
      "block-map.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("item.value.name");
    expect(code).toContain("item.value.visible");
    expect(code).toContain("Hidden");
  });

  it("does not treat a nested function return as the map callback result", () => {
    const code = transformVynnOxc(
      `function Page() {
        return items.map((item) => {
          const render = () => <li>{item.name}</li>;
          return item.name;
        });
      }`,
      "nested-return-map.tsx",
    );

    expect(code).not.toContain("_$for(");
    expect(code).toContain("items.map");
    expect(code).toContain("render");
  });

  it("does not lower async map callbacks as synchronous Vynn lists", () => {
    const code = transformVynnOxc(
      `function Page() {
        return items.map(async (item) => <li>{item.name}</li>);
      }`,
      "async-map.tsx",
    );

    expect(code).not.toContain("_$for(");
    expect(code).toContain("items.map");
    expect(code).toContain("async");
  });

  it("keeps function map callbacks and their thisArg intact", () => {
    const code = transformVynnOxc(
      `function Page() {
        return items.map(function (item) {
          return <li>{item.name}</li>;
        }, context);
      }`,
      "function-map-this-arg.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain(".bind(context)");
    expect(code).toContain("item.value.name");
  });

  it("uses positional item and reactive index accessors by default", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item, index) => <li>{item.name}:{index}</li>)}</>;
      }`,
      "positional-list.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("item.value.name");
    expect(code).toContain("index");
    expect(code).toContain("index.value");
  });

  it("supports string literal keys on directly returned list rows", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => <li key="fixed">{item.name}</li>)}</>;
      }`,
      "string-key.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain('return "fixed"');
    expect(code).not.toContain('key="fixed"');
  });

  it("rejects duplicate key attributes on a list row", () => {
    expect(() =>
      transformVynnOxc(
        `function Page() {
          return <>{items.map((item) => <li key={item.id} key={item.code} />)}</>;
        }`,
        "duplicate-key.tsx",
      ),
    ).toThrow("A list row can only declare one key attribute");
  });

  it("supports destructured keyed list item parameters", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map(({ id, name }) => <li key={id}>{name}</li>)}</>;
      }`,
      "destructured-key.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("id");
    expect(code).toContain("name");
    expect(code).toContain("value");
  });

  it("uses the index when a keyed row key refers to the map index", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item, index) => <li key={index}>{item.name}</li>)}</>;
      }`,
      "index-key.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("return index");
    // The selector receives the original numeric Array#map index.
  });

  it("provides a reactive index when a keyed row reads it", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item, index) => (
          <li key={item.id}>{item.name}:{index}</li>
        ))}</>;
      }`,
      "keyed-render-index.tsx",
    );

    expect(code).toContain("index.value");
  });

  it("transforms keyed item references inside call callees", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => (
          <li key={item.id}>
            {item.dateUpdated.toLocaleDateString()}
            {item.getTitle()}
            {(() => item.name)()}
            {format(item.name)}
          </li>
        ))}</>;
      }`,
      "keyed-call-callees.tsx",
    );

    expect(code).toContain("item.value.dateUpdated.toLocaleDateString()");
    expect(code).toContain("item.value.getTitle()");
    expect(code).toContain("item.value.name");
    expect(code).toMatch(/=>\s*item\.value\.name/);
    expect(code).toContain("format(item.value.name)");
    // The key selector still receives the original item, not its state cell.
    expect(code).toContain("return item.id");
  });

  it("keeps keyed rows with event handlers on the reactive row path", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => <li key={item.id} onClick={() => select(item)} />)}</>;
      }`,
      "keyed-event-row.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("_$on");
    expect(code).toContain("select(item.value)");
  });

  it("lowers keyed component roots without renderer optimization flags", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => <Row key={item.id} item={item} />)}</>;
      }`,
      "keyed-component-root.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("return item.id");
  });

  it("keeps keyed component roots with refs and event props on the reactive row path", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => (
          <Row key={item.id} item={item} ref={rowRef} onClick={handleClick} />
        ))}</>;
      }`,
      "keyed-component-root-lifecycle.tsx",
    );

    expect(code).toContain("_$for");
  });

  it("wraps direct component map callbacks in a live positional props accessor", () => {
    const code = transformVynnOxc(
      `function Row(props: { name: string }) {
        return <li>{props.name}</li>;
      }
      function Page() {
        return <ul>{items.map(Row)}</ul>;
      }`,
      "direct-component-map.tsx",
    );

    expect(code).toContain("_$forItemProps");
    expect(code).toContain("Row(_$forItemProps(_item))");
  });

  it("keeps keyed rows containing nested components on the reactive row path", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>{items.map((item) => <li key={item.id}><Row item={item} /></li>)}</>;
      }`,
      "keyed-component-row.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("Row(");
    expect(code).toContain("item");
  });

  it("serializes keyed table rows as one complete row template", () => {
    const code = transformVynnOxc(
      `function Page() {
        return (
          <table>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.id}</td>
                  <td>Hi key-{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      }`,
      "keyed-table-row-template.tsx",
    );

    expect(code).toContain(
      "<tr><td><!--$v0--></td><td>Hi key-<!--$v1--></td></tr>",
    );
    expect(code).not.toContain('"<tr></tr>"');
    expect(code).not.toContain('"<td></td>"');
    expect(code).toContain("_$for");
  });

  it("lowers nested head elements as ordinary JSX without metadata registration", () => {
    const code = transformVynnOxc(
      `function Page(props: { description: string }) {
        return <><head><title>Vynn</title><meta name="description" content={props.description} /></head><main>Home</main></>;
      }`,
      "head-elements.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("props.description");
    expect(code).not.toContain("_$registerHead");
    expect(code).not.toContain("_$registerHeadGroup");
  });

  it("compiles dynamic title contents as one text binding", () => {
    const code = transformVynnOxc(
      `function Document(props: { title: string }) {
        return <html>
          <head><title>Welcome {props.title}<span> today</span></title></head>
          <body><main>Home</main></body>
        </html>;
      }`,
      "dynamic-title.tsx",
    );

    expect(code).toContain("_$insert");
    expect(code).toContain("props.title");
    expect(code).toContain("Welcome ");
    expect(code).toContain(" today");
    expect(code).not.toContain("<!--$v0-->");
  });

  it("rejects complete documents without exactly one direct head and body", () => {
    expect(() =>
      transformVynnOxc(
        "function Page() { return <html><body>Only body</body></html>; }",
        "missing-head.tsx",
      ),
    ).toThrow("must contain exactly one direct <head> and one direct <body>");
  });

  it("uses the regular element path for textarea content", () => {
    const code = transformVynnOxc(
      `function Form(props: { value: string }) {
        return <textarea className="field" value={props.value}>{props.value}</textarea>;
      }`,
      "textarea.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("_$attr");
    expect(code).toContain("_$insert");
    expect(code).toContain("textarea");
    expect(code).toContain("props.value");
  });

  it("uses the regular element path for option elements", () => {
    const code = transformVynnOxc(
      `function Choice(props: { value: string }) {
        return <option value={props.value} selected={true}>{props.value}</option>;
      }`,
      "option.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("_$attr");
    expect(code).toContain("_$insert");
    expect(code).toContain("option");
  });

  it("omits render-generation owners for simple scalar child expressions", () => {
    const code = transformVynnOxc(
      `function Row(props) {
        return <td>{props.row.id}</td>;
      }`,
      "scalar-child-owner.tsx",
    );

    expect(code).toContain("props.row.id");
    expect(code).toContain("false");
  });

  it("keeps render-generation owners for component child expressions", () => {
    const code = transformVynnOxc(
      `function Row(props) {
        return <td><Cell value={props.row.id} /></td>;
      }`,
      "component-child-owner.tsx",
    );

    expect(code).toContain("Cell(");
    expect(code).toContain("true");
  });

  it("normalizes static aliases and boolean attributes in regular element setup", () => {
    const code = transformVynnOxc(
      `function Input() {
        return <textarea className="field" disabled={true} required={false} aria-label="Note" />;
      }`,
      "attribute-fallback.tsx",
    );

    expect(code).toContain('"className"');
    expect(code).toContain('"disabled"');
    expect(code).toContain("() => true");
    expect(code).toContain("() => false");
    expect(code).toContain('"aria-label"');
  });

  it("preserves dynamic component refs as ref methods", () => {
    const code = transformVynnOxc(
      `function Parent() {
        let instance;
        return <Child ref={instance} />;
      }`,
      "component-ref.tsx",
    );

    expect(code).toContain("ref(r$)");
    expect(code).toContain("typeof _ref");
    expect(code).toContain("instance = r$");
  });

  it("supports callback refs on components", () => {
    const code = transformVynnOxc(
      `function Parent() {
        return <Child ref={(instance) => register(instance)} />;
      }`,
      "component-callback-ref.tsx",
    );

    expect(code).toContain("ref(r$)");
    expect(code).toContain("register(instance)");
    expect(code).toContain("typeof _ref");
  });

  it("preserves child evaluation order before later host-element setup", () => {
    const code = transformVynnOxc(
      `function Parent() {
        return <Card>
          {createFirst()}
          <span>Static child</span>
          <button onClick={handleClick}>Last child</button>
        </Card>;
      }`,
      "component-child-order.tsx",
    );

    expect(code).toContain("get children()");
    expect(code).toContain("createFirst()");
    expect(code).toContain("Static child");
    expect(code).toContain("handleClick");
  });

  it("keeps optional chains and TypeScript wrappers in dynamic expressions", () => {
    const code = transformVynnOxc(
      `function Page(props: { user?: { name: string } }) {
        const name = (props.user?.name! as string);
        return <p>{name}</p>;
      }`,
      "typed-expression.tsx",
    );

    expect(code).toContain("props.user?.name");
    expect(code).toContain("_$insert");
  });

  it("escapes static text and attribute content in templates", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <p title='A "quoted" value'>1 &lt; 2 &amp; 3</p>;
      }`,
      "escaped-template.tsx",
    );

    expect(code).toContain("&lt;");
    expect(code).toContain("&amp;");
    expect(code).toContain("&quot;");
  });


  it("inserts a tbody wrapper when a table contains direct rows", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <table><tr><td>One</td></tr><tr><td>Two</td></tr></table>;
      }`,
      "table-rows.tsx",
    );

    expect(code).toContain("<tbody>");
    expect(code).toContain("<tr><td>One</td></tr>");
    expect(code).toContain("<tr><td>Two</td></tr>");
  });

  it("uses regular rendering for invalid table child nesting", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <table><div>Not a table row</div></table>;
      }`,
      "invalid-table-child.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("Not a table row");
  });

  it("uses regular rendering when a void element has children", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <img>unexpected child</img>;
      }`,
      "void-element-child.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("unexpected child");
  });

  it("compiles a complete html document with one direct head and body", () => {
    const code = transformVynnOxc(
      `function Document() {
        return <html><head><title>Vynn</title></head><body><main>Home</main></body></html>;
      }`,
      "complete-document.tsx",
    );

    expect(code).toContain("<html>");
    expect(code).toContain("<head>");
    expect(code).toContain("<body>");
    expect(code).toContain("Home");
  });

  it("keeps empty dynamic values represented by an anchor", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <div>{""}{0}{false}</div>;
      }`,
      "empty-dynamic-values.tsx",
    );

    expect(code).toContain("<!--$0-->");
    expect(code).toContain("false");
  });

  it("falls back for attributes reserved for Vynn hydration metadata", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <div data-vynn-bind-count="1" />;
      }`,
      "reserved-hydration-attribute.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("data-vynn-bind-count");
  });

  it("omits false boolean attributes from a static template", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <button disabled={false} hidden={true}>Save</button>;
      }`,
      "boolean-template-attributes.tsx",
    );

    expect(code).toContain("hidden");
    expect(code).not.toContain("disabled");
  });

  it("escapes static text and quoted attribute values", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <div title={'say "hello"'}>A &amp; B &lt; C</div>;
      }`,
      "escaped-template-values.tsx",
    );

    expect(code).toContain("&quot;");
    expect(code).toContain("&amp;");
    expect(code).toContain("&lt;");
  });

  it("keeps dynamic attributes out of the static template markup", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string }) {
        return <button title={props.label}>Save</button>;
      }`,
      "dynamic-template-attribute.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("_$attr");
    expect(code).toContain("props.label");
  });


  it("serializes valid table sections and their rows", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <table>
          <thead><tr><th>Heading</th></tr></thead>
          <tbody><tr><td>Cell</td></tr></tbody>
          <tfoot><tr><td>Footer</td></tr></tfoot>
        </table>;
      }`,
      "table-sections.tsx",
    );

    expect(code).toContain("<thead><tr><th>Heading</th></tr></thead>");
    expect(code).toContain("<tbody><tr><td>Cell</td></tr></tbody>");
    expect(code).toContain("<tfoot><tr><td>Footer</td></tr></tfoot>");
  });

  it("rejects complete documents without a direct head and body", () => {
    expect(() =>
      transformVynnOxc(
        "function Document() { return <html><head /><main>Home</main></html>; }",
        "missing-document-body.tsx",
      ),
    ).toThrow(/exactly one direct <head> and one direct <body>/);
  });

  it("uses regular rendering for unsupported camel-case HTML attributes", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <div ariaLabel="not an HTML attribute" />;
      }`,
      "unsupported-html-attribute.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("ariaLabel");
  });

  it("uses ordinary title element rendering for component children", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <><title><TitleParts /></title><main>Home</main></>;
      }`,
      "component-title-content.tsx",
    );

    expect(code).not.toContain("_$registerHead");
    expect(code).toContain("TitleParts(");
    expect(code).toContain("_$staticTemplate");
  });


  it("applies spread, ref, event, and attribute bindings to a template", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <button
          {...props.buttonProps}
          ref={props.buttonRef}
          onDoubleClickCapture={props.onDoubleClick}
          title={props.title}
        >Save</button>;
      }`,
      "combined-template-bindings.tsx",
    );

    expect(code).toContain("_$spread");
    expect(code).toContain("_$on");
    expect(code).toContain("_$attr");
    expect(code).toContain("dblclick");
    expect(code).toContain("true");
  });

  it("falls back for event attributes that do not name an event", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <button onCapture="not-an-event">Save</button>;
      }`,
      "invalid-event-name.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).toContain("onCapture");
  });


  it("uses regular setup for invalid event names and non-identifier refs", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <textarea
          {...props.attributes}
          ref={props.refs.current}
          on="short"
          data="not an event"
          onclick="lowercase"
          onCapture="empty event"
          required
          title={props.title}
        />;
      }`,
      "fallback-attributes.tsx",
    );

    expect(code).toContain("_$spread");
    expect(code).toContain("_$attr");
    expect(code).toContain("props.refs.current");
    expect(code).toContain("required");
    expect(code).not.toContain("_$on");
  });

  it("keeps each child kind in regular element fallback rendering", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <textarea>
          Before
          {0}
          {props.value}
          {(() => props.label)()}
          {items.map((item) => <span>{item.name}</span>)}
          <Child />
          <>
            <strong>Nested</strong>
            {props.tail}
          </>
        </textarea>;
      }`,
      "fallback-children.tsx",
    );

    expect(code).toContain("_$insert");
    expect(code).toContain("_$for");
    expect(code).toContain("props.label");
    expect(code).toContain("Child(");
    expect(code).toContain("Nested");
    expect(code).toContain("props.tail");
  });

  it("passes member-expression refs to component ref methods", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <Input ref={props.refs.current} />;
      }`,
      "component-member-ref.tsx",
    );

    expect(code).toContain("ref(r$)");
    expect(code).toContain("props.refs.current");
    expect(code).toContain("typeof _ref");
  });


  it("preserves component and fragment child order before later host siblings", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <Card>
          {props.first}
          <Child />
          <>
            {props.middle}
            <strong>Nested</strong>
          </>
          <span>Last host</span>
          {"literal"}
          {/* no child */}
          {0}
          {props.enabled && <em>Enabled</em>}
          {props.fallback || <Fallback />}
        </Card>;
      }`,
      "fallback-child-order.tsx",
    );

    expect(code).toContain("const _child");
    expect(code).toContain("Child(");
    expect(code).toContain("Nested");
    expect(code).toContain("Last host");
    expect(code).toContain('"literal"');
    expect(code).toContain("_$if");
    expect(code).toContain("_$region");
    expect(code).toContain("Fallback(");
  });

  it("keeps static siblings in a fallback element's child setup", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <textarea>First <strong>middle</strong> last</textarea>;
      }`,
      "fallback-children.tsx",
    );

    expect(code).toContain("_$insert");
    expect(code).toContain("First ");
    expect(code).toContain("middle");
    expect(code).toContain(" last");
  });
});


describe("native list rendering option", () => {
  it("keeps JSX map callbacks as native .map calls inside a reactive region", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{items.map((item, index) => <li>{item.name}:{index}</li>)}</ul>;
      }`,
      "native-map.tsx",
      { useFor: false },
    );

    expect(code).toContain("items.map");
    expect(code).toContain("_$region");
    expect(code).not.toContain("_$for");
    expect(code).not.toContain("item.value");
    expect(code).not.toContain("index.value");
  });

  it("keeps named JSX map callbacks as ordinary callbacks", () => {
    const code = transformVynnOxc(
      `function renderItem(item, index) {
        return <li>{item.name}:{index}</li>;
      }
      function Page() {
        return <ul>{items.map(renderItem)}</ul>;
      }`,
      "native-named-map.tsx",
      { useFor: false },
    );

    expect(code).toContain("items.map(renderItem)");
    expect(code).toContain("_$region");
    expect(code).not.toContain("_$for");
    expect(code).not.toContain("__vynn_for_");
    expect(code).not.toContain("item.value");
    expect(code).not.toContain("index.value");
  });

  it("uses a reactive region for JSX arrays without generating $for", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <section>{[<span>First</span>, <span>Second</span>]}</section>;
      }`,
      "native-array.tsx",
      { useFor: false },
    );

    expect(code).toContain("_$region");
    expect(code).not.toContain("_$for");
    expect(code).toContain("First");
    expect(code).toContain("Second");
  });
});
