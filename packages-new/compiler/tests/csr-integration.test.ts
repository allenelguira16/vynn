import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { $state, createStateValue } from "@vynn-new/reactivity";
import { compileJSXToIR } from "../src/lower.js";
import { generateDOMExpression } from "../src/codegen-dom.js";
import { generateSSRExpression } from "../src/codegen-ssr.js";
import * as serverRuntime from "../../server/src/index.js";
import { Await as ServerAwait } from "../../server/src/components/await.js";
import { renderToServer } from "../../server/src/server.js";
import type { SSRStreamChunk } from "../../server/src/ssr/async.js";
import * as runtime from "../../render/src/index.js";
import type { RenderValue } from "../../render/src/dom/nodes.js";

type TestWindow = Window & typeof globalThis & { close(): void };

const require = createRequire(import.meta.url);
const JSDOM = (require("jsdom") as {
  JSDOM: new (markup: string) => { window: TestWindow };
}).JSDOM;

let dom: { window: TestWindow };

function compileRender(source: string): (props: Record<string, unknown>) => RenderValue {
  const program = compileJSXToIR(source, "csr-integration.tsx");
  const generated = generateDOMExpression(program, {
    runtimeIdentifier: "$",
    templatePrefix: "$template",
    variablePrefix: "$local"
  });
  const body = generated.templateDeclarations.join("\n") +
    "\nreturn (props) => (" + generated.expression + ");";
  return new Function("$", "Await", "Catch", body)(
    runtime,
    runtime.Await,
    runtime.Catch
  ) as (
    props: Record<string, unknown>
  ) => RenderValue;
}

function compileServerRender(source: string): (props: Record<string, unknown>) => AsyncIterable<SSRStreamChunk> {
  const program = compileJSXToIR(source, "ssr-integration.tsx");
  const generated = generateSSRExpression(program, {
    runtimeIdentifier: "$",
    variablePrefix: "$ssr"
  });
  const body = "return (props) => (" + generated + ");";
  return new Function("$", "Await", "Catch", body)(
    serverRuntime,
    ServerAwait,
    serverRuntime.Catch
  ) as (
    props: Record<string, unknown>
  ) => AsyncIterable<SSRStreamChunk>;
}

beforeAll(() => {
  dom = new JSDOM("<!doctype html><html><body></body></html>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("Element", dom.window.Element);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("Text", dom.window.Text);
  vi.stubGlobal("Comment", dom.window.Comment);
  vi.stubGlobal("DocumentFragment", dom.window.DocumentFragment);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
});

beforeEach(() => {
  document.body.replaceChildren();
});

afterAll(() => {
  vi.unstubAllGlobals();
  dom.window.close();
});

describe("compiler-to-DOM CSR integration", () => {
  it("mounts compiled reactive text and updates a stable DOM node", () => {
    const render = compileRender(
      "export function App(props) { return <button title={props.title} onClick={props.onClick}>{props.label}</button> }"
    );
    const label = createStateValue("first");
    const clicks = createStateValue(0);
    const host = document.createElement("div");
    document.body.append(host);

    const root = runtime.mount(
      () => render({
        get title() { return "counter"; },
        get label() { return label.value; },
        onClick: () => { clicks.value++; }
      }),
      host
    );

    const button = host.querySelector("button");
    const text = button?.firstChild;
    expect(button?.textContent).toBe("first");
    expect(button?.getAttribute("title")).toBe("counter");

    label.value = "updated";
    expect(button?.textContent).toBe("updated");
    expect(button?.firstChild).toBe(text);

    button?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    expect(clicks.value).toBe(1);

    root.dispose();
    expect(host.querySelector("button")).toBeNull();
  });

  it("compiles keyed each blocks and moves original rows after reorder", () => {
    const render = compileRender(
      "export function App(props) { return <ul>{props.items.map((item) => <li key={item.id}>{item.label}</li>)}</ul> }"
    );
    const items = createStateValue([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" }
    ]);
    const host = document.createElement("div");
    document.body.append(host);

    const root = runtime.mount(
      () => render({ get items() { return items.value; } }),
      host
    );

    const initialRows = Array.from(host.querySelectorAll("li"));
    expect(initialRows.map(row => row.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);

    items.value = [items.value[2]!, items.value[0]!, items.value[1]!];

    const reorderedRows = Array.from(host.querySelectorAll("li"));
    expect(reorderedRows.map(row => row.textContent)).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(reorderedRows[0]).toBe(initialRows[2]);
    expect(reorderedRows[1]).toBe(initialRows[0]);
    expect(reorderedRows[2]).toBe(initialRows[1]);

    root.dispose();
    expect(host.querySelector("ul")).toBeNull();
  });

  it("hydrates root dynamic text and updates the original server Text node", async () => {
    const source = "export function App(props) { return <>{props.value}</> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({ value: "server text" }),
      "string",
      new Request("https://example.test/root-text")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);
    const serverAnchor = Array.from(host.childNodes).find(node =>
      node.nodeType === 8 && (node as Comment).data === "vynn:0"
    ) as Comment;
    const serverText = serverAnchor.nextSibling as Text;
    expect(serverText?.data).toBe("server text");

    const value = createStateValue("client text");
    const root = runtime.hydrate(() => renderClient({
      get value() { return value.value; }
    }), host);

    expect(serverAnchor.nextSibling).toBe(serverText);
    expect(serverText.data).toBe("client text");

    value.value = "updated text";
    expect(serverText.data).toBe("updated text");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates RCDATA and raw-text elements without comment anchors", async () => {
    const source =
      'export function App(props) { return <><textarea>{props.value}</textarea><title>Title: {props.title}</title><style>{props.css}</style></> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({ value: "server <value>", title: "server & title", css: ".note{color:red}" }),
      "string",
      new Request("https://example.test/raw-text-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const serverTextarea = host.querySelector("textarea")!;
    const serverTextareaText = serverTextarea.firstChild as Text;
    const serverTitle = host.querySelector("title")!;
    const serverTitleText = serverTitle.firstChild as Text;
    const serverStyle = host.querySelector("style")!;
    const serverStyleText = serverStyle.firstChild as Text;
    expect(serverTextarea.value).toBe("server <value>");
    expect(serverTitle.textContent).toBe("Title: server & title");
    expect(serverStyle.textContent).toBe(".note{color:red}");

    const value = createStateValue("client <value>");
    const title = createStateValue("client & title");
    const css = createStateValue(".note{color:blue}");
    const root = runtime.hydrate(() => renderClient({
      get value() { return value.value; },
      get title() { return title.value; },
      get css() { return css.value; }
    }), host);

    expect(host.querySelector("textarea")).toBe(serverTextarea);
    expect(serverTextarea.firstChild).toBe(serverTextareaText);
    expect(serverTextarea.value).toBe("client <value>");
    expect(serverTextareaText.data).toBe("client <value>");
    expect(host.querySelector("title")).toBe(serverTitle);
    expect(serverTitle.firstChild).toBe(serverTitleText);
    expect(serverTitle.textContent).toBe("Title: client & title");
    expect(serverTitleText.data).toBe("Title: client & title");
    expect(host.querySelector("style")).toBe(serverStyle);
    for (const element of [serverTextarea, serverTitle, serverStyle]) {
      expect(Array.from(element.attributes).some(attribute =>
        attribute.name.startsWith("data-vynn-bind-raw-")
      )).toBe(false);
    }
    expect(serverStyle.firstChild).toBe(serverStyleText);
    expect(serverStyleText.data).toBe(".note{color:blue}");

    value.value = "updated <textarea>";
    title.value = "updated & title";
    css.value = ".note{color:green}";
    expect(serverTextarea.value).toBe("updated <textarea>");
    expect(serverTextarea.firstChild).toBe(serverTextareaText);
    expect(serverTextareaText.data).toBe("updated <textarea>");
    expect(serverTitle.textContent).toBe("Title: updated & title");
    expect(serverTitle.firstChild).toBe(serverTitleText);
    expect(serverStyle.firstChild).toBe(serverStyleText);
    expect(serverStyleText.data).toBe(".note{color:green}");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("preserves user-edited form state during hydration, then resumes controlled updates", async () => {
    const source =
      'export function App(props) { return <><input value={props.value} /><input type="checkbox" checked={props.checked} /><textarea>{props.text}</textarea><select><option value="first" selected={props.selected === "first"}>First</option><option value="second" selected={props.selected === "second"}>Second</option></select></> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({
        value: "server value",
        checked: true,
        text: "server textarea",
        selected: "first"
      }),
      "string",
      new Request("https://example.test/form-state-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const input = host.querySelector("input:not([type])") as HTMLInputElement;
    const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const textarea = host.querySelector("textarea")!;
    const textareaText = textarea.firstChild as Text;
    const select = host.querySelector("select")!;
    const options = Array.from(select.options);
    const [firstOption, secondOption] = options;

    expect(input.defaultValue).toBe("server value");
    expect(checkbox.defaultChecked).toBe(true);
    expect(textarea.defaultValue).toBe("server textarea");
    expect(firstOption?.defaultSelected).toBe(true);
    expect(secondOption?.defaultSelected).toBe(false);

    // Simulate edits made by the user before the client bundle hydrates.
    input.value = "typed before hydration";
    checkbox.checked = false;
    textarea.value = "typed textarea before hydration";
    select.value = "second";

    const value = createStateValue("client value");
    const checked = createStateValue(true);
    const text = createStateValue("client textarea");
    const selected = createStateValue("first");
    const root = runtime.hydrate(() => renderClient({
      get value() { return value.value; },
      get checked() { return checked.value; },
      get text() { return text.value; },
      get selected() { return selected.value; }
    }), host);

    expect(host.querySelector("input:not([type])")).toBe(input);
    expect(input.value).toBe("typed before hydration");
    expect(checkbox.checked).toBe(false);
    expect(textarea.firstChild).toBe(textareaText);
    expect(textarea.value).toBe("typed textarea before hydration");
    expect(select.value).toBe("second");
    expect(firstOption?.selected).toBe(false);
    expect(secondOption?.selected).toBe(true);

    // Client state remains authoritative for changes made after hydration.
    value.value = "controlled update";
    checked.value = true;
    text.value = "controlled textarea update";
    selected.value = "first";

    expect(input.value).toBe("controlled update");
    expect(checkbox.checked).toBe(true);
    expect(textarea.value).toBe("controlled textarea update");
    expect(textarea.firstChild).toBe(textareaText);
    expect(select.value).toBe("first");
    expect(firstOption?.selected).toBe(true);
    expect(secondOption?.selected).toBe(false);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates SVG and MathML trees with browser-correct integration-point namespaces", async () => {
    const source =
      'export function App(props) { return <main><svg viewBox={props.viewBox} xml:lang={props.lang}><g><path d={props.path} /><use xlink:href={props.href} /></g><foreignObject><div data-label={props.label}>{props.label}</div></foreignObject><desc><span>{props.description}</span></desc><title><strong>{props.svgTitle}</strong></title></svg><math><mrow><mi><span>{props.mathText}</span></mi></mrow><mtext><span>{props.mathText}</span></mtext><annotation-xml encoding="text/html"><article>{props.annotationText}</article></annotation-xml></math></main> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({
        viewBox: "0 0 100 100",
        lang: "en",
        path: "M0 0L10 10",
        href: "#server-shape",
        label: "server label",
        description: "server description",
        svgTitle: "server SVG title",
        mathText: "server math text",
        annotationText: "server annotation"
      }),
      "string",
      new Request("https://example.test/foreign-content-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const serverSvg = host.querySelector("svg")!;
    const serverGroup = serverSvg.querySelector("g")!;
    const serverPath = serverSvg.querySelector("path")!;
    const serverUse = serverSvg.querySelector("use")!;
    const serverForeignObject = serverSvg.querySelector("foreignObject")!;
    const serverForeignDiv = serverForeignObject.querySelector("div")!;
    const serverDescription = serverSvg.querySelector("desc span")!;
    const serverSvgTitle = serverSvg.querySelector("title strong")!;
    const serverMath = host.querySelector("math")!;
    const serverMrow = serverMath.querySelector("mrow")!;
    const serverMi = serverMath.querySelector("mi")!;
    const serverMiSpan = serverMi.querySelector("span")!;
    const serverMtextSpan = serverMath.querySelector("mtext span")!;
    const serverAnnotation = serverMath.querySelector("annotation-xml")!;
    const serverArticle = serverAnnotation.querySelector("article")!;

    const svgNS = "http://www.w3.org/2000/svg";
    const mathNS = "http://www.w3.org/1998/Math/MathML";
    const htmlNS = "http://www.w3.org/1999/xhtml";
    const xlinkNS = "http://www.w3.org/1999/xlink";
    const xmlNS = "http://www.w3.org/XML/1998/namespace";

    expect(serverSvg.namespaceURI).toBe(svgNS);
    expect(serverGroup.namespaceURI).toBe(svgNS);
    expect(serverPath.namespaceURI).toBe(svgNS);
    expect(serverUse.namespaceURI).toBe(svgNS);
    expect(serverForeignObject.namespaceURI).toBe(svgNS);
    expect(serverForeignDiv.namespaceURI).toBe(htmlNS);
    expect(serverDescription.namespaceURI).toBe(htmlNS);
    expect(serverSvgTitle.namespaceURI).toBe(htmlNS);
    expect(serverMath.namespaceURI).toBe(mathNS);
    expect(serverMrow.namespaceURI).toBe(mathNS);
    expect(serverMi.namespaceURI).toBe(mathNS);
    expect(serverMiSpan.namespaceURI).toBe(htmlNS);
    expect(serverMtextSpan.namespaceURI).toBe(htmlNS);
    expect(serverAnnotation.namespaceURI).toBe(mathNS);
    expect(serverArticle.namespaceURI).toBe(htmlNS);

    const viewBox = createStateValue("0 0 200 200");
    const lang = createStateValue("fr");
    const pathValue = createStateValue("M1 1L20 20");
    const href = createStateValue("#client-shape");
    const label = createStateValue("client label");
    const description = createStateValue("client description");
    const svgTitle = createStateValue("client SVG title");
    const mathText = createStateValue("client math text");
    const annotationText = createStateValue("client annotation");

    const root = runtime.hydrate(() => renderClient({
      get viewBox() { return viewBox.value; },
      get lang() { return lang.value; },
      get path() { return pathValue.value; },
      get href() { return href.value; },
      get label() { return label.value; },
      get description() { return description.value; },
      get svgTitle() { return svgTitle.value; },
      get mathText() { return mathText.value; },
      get annotationText() { return annotationText.value; }
    }), host);

    expect(host.querySelector("svg")).toBe(serverSvg);
    expect(serverSvg.querySelector("g")).toBe(serverGroup);
    expect(serverSvg.querySelector("path")).toBe(serverPath);
    expect(serverSvg.querySelector("use")).toBe(serverUse);
    expect(serverForeignObject.querySelector("div")).toBe(serverForeignDiv);
    expect(serverSvg.querySelector("desc span")).toBe(serverDescription);
    expect(serverSvg.querySelector("title strong")).toBe(serverSvgTitle);
    expect(host.querySelector("math")).toBe(serverMath);
    expect(serverMath.querySelector("mrow")).toBe(serverMrow);
    expect(serverMath.querySelector("mi")).toBe(serverMi);
    expect(serverMi.querySelector("span")).toBe(serverMiSpan);
    expect(serverMath.querySelector("mtext span")).toBe(serverMtextSpan);
    expect(serverAnnotation.querySelector("article")).toBe(serverArticle);

    expect(serverSvg.getAttribute("viewBox")).toBe("0 0 200 200");
    expect(serverSvg.getAttributeNS(xmlNS, "lang")).toBe("fr");
    expect(serverPath.getAttribute("d")).toBe("M1 1L20 20");
    expect(serverUse.getAttributeNS(xlinkNS, "href")).toBe("#client-shape");
    expect(serverForeignDiv.getAttribute("data-label")).toBe("client label");
    expect(serverDescription.textContent).toBe("client description");
    expect(serverSvgTitle.textContent).toBe("client SVG title");
    expect(serverMiSpan.textContent).toBe("client math text");
    expect(serverMtextSpan.textContent).toBe("client math text");
    expect(serverArticle.textContent).toBe("client annotation");

    pathValue.value = "M2 2L30 30";
    href.value = "#updated-shape";
    label.value = "updated label";
    description.value = "updated description";
    svgTitle.value = "updated SVG title";
    mathText.value = "updated math text";
    annotationText.value = "updated annotation";

    expect(serverPath.getAttribute("d")).toBe("M2 2L30 30");
    expect(serverUse.getAttributeNS(xlinkNS, "href")).toBe("#updated-shape");
    expect(serverForeignDiv.textContent).toBe("updated label");
    expect(serverDescription.textContent).toBe("updated description");
    expect(serverSvgTitle.textContent).toBe("updated SVG title");
    expect(serverMiSpan.textContent).toBe("updated math text");
    expect(serverMtextSpan.textContent).toBe("updated math text");
    expect(serverArticle.textContent).toBe("updated annotation");
    expect(serverPath.namespaceURI).toBe(svgNS);
    expect(serverForeignDiv.namespaceURI).toBe(htmlNS);
    expect(serverMiSpan.namespaceURI).toBe(htmlNS);
    expect(serverArticle.namespaceURI).toBe(htmlNS);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates a root conditional branch and preserves its server element", async () => {
    const source =
      "export function App(props) { return <>{props.visible ? <strong>Visible</strong> : <em>Hidden</em>}</> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({ visible: true }),
      "string",
      new Request("https://example.test/root-conditional")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);
    const serverStrong = host.querySelector("strong")!;
    const visible = createStateValue(true);
    const root = runtime.hydrate(() => renderClient({
      get visible() { return visible.value; }
    }), host);

    expect(host.querySelector("strong")).toBe(serverStrong);
    expect(host.textContent).toContain("Visible");

    visible.value = false;
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("Hidden");

    visible.value = true;
    expect(host.querySelector("strong")).not.toBe(serverStrong);
    expect(host.querySelector("strong")?.textContent).toBe("Visible");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates a root keyed list and reorders the original server rows", async () => {
    const source =
      "export function App(props) { return <>{props.items.map((item) => <li key={item.id}>{item.label}</li>)}</> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const initial = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" }
    ];
    const response = await renderToServer(
      () => renderServer({ items: initial }),
      "string",
      new Request("https://example.test/root-keyed-list")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);
    const serverRows = Array.from(host.querySelectorAll("li"));
    const items = createStateValue(initial);
    const root = runtime.hydrate(() => renderClient({
      get items() { return items.value; }
    }), host);

    expect(Array.from(host.querySelectorAll("li"))).toEqual(serverRows);
    expect(serverRows.map(row => row.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);

    items.value = [items.value[2]!, items.value[0]!, items.value[1]!];
    const reordered = Array.from(host.querySelectorAll("li"));
    expect(reordered).toEqual([serverRows[2], serverRows[0], serverRows[1]]);
    expect(reordered.map(row => row.textContent)).toEqual(["Gamma", "Alpha", "Beta"]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates dynamic attributes, spreads, events, and refs on the server element", async () => {
    const source =
      "export function App(props) { return <button title={props.title} data-ready={props.ready} {...props.attrs} onClick={props.onClick} ref={props.buttonRef}>{props.label}</button> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({
        title: "server title",
        ready: true,
        attrs: { "aria-label": "server button" },
        onClick: () => undefined,
        buttonRef: () => undefined,
        label: "Save"
      }),
      "string",
      new Request("https://example.test/root-attributes")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);
    const serverButton = host.querySelector("button")!;
    const title = createStateValue("client title");
    const ready = createStateValue(false);
    const attrs = createStateValue<Record<string, unknown>>({
      "aria-label": "client button",
      "data-extra": "present"
    });
    let clicks = 0;
    const refs: Array<Element | null> = [];

    const root = runtime.hydrate(() => renderClient({
      get title() { return title.value; },
      get ready() { return ready.value; },
      get attrs() { return attrs.value; },
      onClick: () => { clicks++; },
      buttonRef: (element: Element | null) => { refs.push(element); },
      label: "Save"
    }), host);

    const button = host.querySelector("button")!;
    expect(button).toBe(serverButton);
    expect(button.getAttribute("title")).toBe("client title");
    expect(button.getAttribute("data-ready")).toBeNull();
    expect(button.getAttribute("aria-label")).toBe("client button");
    expect(button.getAttribute("data-extra")).toBe("present");
    expect(Array.from(button.attributes).some(attribute =>
      attribute.name.startsWith("data-vynn-bind-attr-") ||
      attribute.name.startsWith("data-vynn-bind-spread-")
    )).toBe(false);
    expect(refs[0]).toBe(serverButton);

    button.click();
    expect(clicks).toBe(1);

    title.value = "updated title";
    ready.value = true;
    attrs.value = { "aria-label": "updated button" };
    expect(button.getAttribute("title")).toBe("updated title");
    expect(button.getAttribute("data-ready")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("updated button");
    expect(button.hasAttribute("data-extra")).toBe(false);
    expect(button).toBe(serverButton);

    root.dispose();
    expect(refs[refs.length - 1]).toBeNull();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates nested component boundaries in place and wires reactive props and events", async () => {
    const childSource =
      "export function Child(props) { return <button title={props.label} onClick={props.onClick}><strong>{props.label}</strong>{props.children}</button> }";
    const appSource =
      "export function App(props) { return <section><Child label={props.label} onClick={props.onClick}><em>{props.label} child</em></Child></section> }";

    const renderChildClient = compileRender(childSource);
    const renderChildServer = compileServerRender(childSource);
    const ChildClient = (props: Record<string, unknown>) => renderChildClient(props);
    const ChildServer = (props: Record<string, unknown>) => renderChildServer(props);

    const appProgram = compileJSXToIR(appSource, "nested-component.tsx");
    const appDOM = generateDOMExpression(appProgram, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const appClientBody = appDOM.templateDeclarations.join("\n") +
      "\nreturn (props) => (" + appDOM.expression + ");";
    const renderAppClient = new Function(
      "$",
      "Await",
      "Child",
      appClientBody
    )(runtime, runtime.Await, ChildClient) as (
      props: Record<string, unknown>
    ) => RenderValue;

    const appSSR = generateSSRExpression(appProgram, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });
    const renderAppServer = new Function(
      "$",
      "Await",
      "Child",
      "return (props) => (" + appSSR + ");"
    )(serverRuntime, ServerAwait, ChildServer) as (
      props: Record<string, unknown>
    ) => AsyncIterable<SSRStreamChunk>;

    const response = await renderToServer(
      () => renderAppServer({
        label: "server label",
        onClick: () => undefined
      }),
      "string",
      new Request("https://example.test/nested-component")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const serverSection = host.querySelector("section")!;
    const serverButton = serverSection.querySelector("button")!;
    const serverStrong = serverButton.querySelector("strong")!;
    const serverEm = serverButton.querySelector("em")!;
    const label = createStateValue("client label");
    let clicks = 0;

    const root = runtime.hydrate(() => renderAppClient({
      get label() { return label.value; },
      onClick: () => { clicks++; }
    }), host);

    expect(host.querySelector("section")).toBe(serverSection);
    expect(host.querySelector("button")).toBe(serverButton);
    expect(serverButton.querySelector("strong")).toBe(serverStrong);
    expect(serverButton.querySelector("em")).toBe(serverEm);
    expect(serverButton.title).toBe("client label");
    expect(serverStrong.textContent).toBe("client label");
    expect(serverEm.textContent).toBe("client label child");

    serverButton.click();
    expect(clicks).toBe(1);

    label.value = "updated label";
    expect(host.querySelector("button")).toBe(serverButton);
    expect(serverButton.querySelector("strong")).toBe(serverStrong);
    expect(serverButton.querySelector("em")).toBe(serverEm);
    expect(serverButton.title).toBe("updated label");
    expect(serverStrong.textContent).toBe("updated label");
    expect(serverEm.textContent).toBe("updated label child");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("streams a compiled SSR Await shell, hydrates it, then applies server and client resolutions", async () => {
    const source =
      'export function App(props) { return <Await value={props.value} fallback="Loading...">{({ result }) => <button onClick={props.onClick}><strong>{result}</strong></button>}</Await> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);

    let resolveServer!: (value: string) => void;
    let resolveClient!: (value: string) => void;
    const serverPromise = new Promise<string>(resolve => { resolveServer = resolve; });
    const clientPromise = new Promise<string>(resolve => { resolveClient = resolve; });

    const response = renderToServer(
      () => renderServer({ value: serverPromise, onClick: () => undefined }),
      "stream",
      new Request("https://example.test/vre2-hydration")
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const shell = await reader.read();
    expect(shell.done).toBe(false);
    const shellHTML = decoder.decode(shell.value);
    expect(shellHTML).toContain("<!--vynn-root-->");
    expect(shellHTML).toContain("<!--/vynn-root-->");
    expect(shellHTML).toContain("Loading...");
    expect(shellHTML).not.toMatch(/<template[^>]*data-vynn-async-patch=/);

    const host = document.createElement("div");
    host.innerHTML = shellHTML;
    // Scripts created through innerHTML are inert in jsdom.
    host.querySelector("script[data-vynn-async-bootstrap]")?.remove();
    document.body.append(host);

    let clicks = 0;
    const root = runtime.hydrate(
      () => renderClient({ value: clientPromise, onClick: () => { clicks++; } }),
      host
    );
    expect(host.textContent).toContain("Loading...");

    resolveServer("server result");
    const patchChunks: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      patchChunks.push(decoder.decode(next.value));
    }
    expect(patchChunks.join("")).toContain('data-vynn-async-patch="async-');

    for (const chunk of patchChunks) host.insertAdjacentHTML("beforeend", chunk);
    host.querySelector("template[data-vynn-async-complete]")?.remove();
    const patchTemplate = host.querySelector<HTMLTemplateElement>(
      'template[data-vynn-async-patch]'
    )!;
    expect(patchTemplate.hasAttribute("data-vynn-async-value")).toBe(true);
    const serverButton = patchTemplate.content.querySelector("button")!;
    const serverStrong = serverButton.querySelector("strong")!;

    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("button")).toBe(serverButton);
    expect(host.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.textContent).toBe("server result");
    serverButton.click();
    expect(clicks).toBe(1);

    // Matching client resolution must not recreate the server-adopted subtree.
    resolveClient("server result");
    await clientPromise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("button")).toBe(serverButton);
    expect(host.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.textContent).toBe("server result");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates an already-resolved SSR Await subtree without recreating its DOM", async () => {
    const source =
      'export function App(props) { return <Await value={props.value} fallback="Loading...">{({ result }) => <strong>{result}</strong>}</Await> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const result = await renderToServer(
      () => renderServer({ value: "preloaded result" }),
      "string",
      new Request("https://example.test/vre2-ready-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = result.body;
    document.body.append(host);

    const serverStrong = host.querySelector("strong")!;
    expect(host.innerHTML).toContain(":ready-->");
    expect(host.innerHTML).toContain("data-vynn-async-result");

    const root = runtime.hydrate(
      () => renderClient({ value: "preloaded result" }),
      host
    );

    expect(host.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.textContent).toBe("preloaded result");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("renders ordinary JSX children after Await resumes a pending async state read", async () => {
    let resolveValue!: (value: string) => void;
    const promise = new Promise<string>(resolve => {
      resolveValue = resolve;
    });
    const value = $state(() => promise);
    const render = compileRender(
      'export function App(props) { return <Await fallback="Loading..."><section><strong>{props.value.value}</strong></section></Await> }'
    );
    const host = document.createElement("div");
    document.body.append(host);

    const root = runtime.mount(() => render({ value }), host);

    expect(host.textContent).toBe("Loading...");

    resolveValue("resolved child");
    await promise;
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(host.querySelector("section strong")?.textContent).toBe("resolved child");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });
  it("hydrates implicit tbody wrappers around direct table row lists", async () => {
    const source =
      "export function App(props) { return <table>{props.items.map((item) => <tr key={item.id}><td>{item.label}</td></tr>)}</table> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const initial = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" }
    ];
    const response = await renderToServer(
      () => renderServer({ items: initial }),
      "string",
      new Request("https://example.test/table-row-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const serverTable = host.querySelector("table")!;
    const serverBody = serverTable.querySelector("tbody")!;
    const serverRows = Array.from(serverBody.querySelectorAll("tr"));
    expect(serverRows.map(row => row.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);

    const items = createStateValue(initial);
    const root = runtime.hydrate(() => renderClient({
      get items() { return items.value; }
    }), host);

    expect(host.querySelector("table")).toBe(serverTable);
    expect(serverTable.querySelector("tbody")).toBe(serverBody);
    expect(Array.from(serverBody.querySelectorAll("tr"))).toEqual(serverRows);

    items.value = [items.value[2]!, items.value[0]!, items.value[1]!];
    expect(Array.from(serverBody.querySelectorAll("tr"))).toEqual([
      serverRows[2], serverRows[0], serverRows[1]
    ]);
    expect(Array.from(serverBody.querySelectorAll("tr")).map(row => row.textContent))
      .toEqual(["Gamma", "Alpha", "Beta"]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates dynamic descendants inside HTMLTemplateElement.content", async () => {
    const source =
      "export function App(props) { return <main><template><section title={props.title}><strong>{props.value}</strong></section></template><p>Outside</p></main> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({ title: "server title", value: "server content" }),
      "string",
      new Request("https://example.test/template-content-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const template = host.querySelector("template")!;
    const serverSection = template.content.querySelector("section")!;
    const serverStrong = template.content.querySelector("strong")!;
    const serverText = serverStrong.firstChild;

    const title = createStateValue("client title");
    const value = createStateValue("client content");
    const root = runtime.hydrate(() => renderClient({
      get title() { return title.value; },
      get value() { return value.value; }
    }), host);

    expect(host.querySelector("template")).toBe(template);
    expect(template.content.querySelector("section")).toBe(serverSection);
    expect(template.content.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.firstChild).toBe(serverText);
    expect(serverSection.getAttribute("title")).toBe("client title");
    expect(serverStrong.textContent).toBe("client content");

    title.value = "updated title";
    value.value = "updated content";
    expect(serverSection.getAttribute("title")).toBe("updated title");
    expect(serverStrong.textContent).toBe("updated content");
    expect(serverStrong.firstChild).toBe(serverText);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("respects block, function, and for-of bindings that shadow each-block variables", () => {
    const render = compileRender(
      'export function App(props) { return <ul>{props.items.map((item) => <li>{(() => { const item = "local"; return item; })() + ":" + (() => { if (true) { var item = "var-local"; } return item; })() + ":" + (() => { let value = ""; for (const item of item.children) { value = item; break; } return value; })() + ":" + item.label}</li>)}</ul> }'
    );
    const host = document.createElement("div");
    document.body.append(host);

    const root = runtime.mount(
      () => render({ items: [
        { label: "outer-a", children: ["loop-a"] },
        { label: "outer-b", children: ["loop-b"] }
      ] }),
      host
    );

    expect(Array.from(host.querySelectorAll("li")).map(row => row.textContent)).toEqual([
      "local:var-local:loop-a:outer-a",
      "local:var-local:loop-b:outer-b"
    ]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates numeric style objects consistently on HTML and SVG elements", async () => {
    const source =
      "export function App(props) { return <><div style={props.htmlStyle}></div><svg><path style={props.svgStyle} /></svg></> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({
        htmlStyle: {
          width: 10,
          opacity: 0.25,
          "--gap": 2,
          "line-height": 1.4,
          aspectRatio: 1.5,
          order: 1
        },
        svgStyle: { opacity: 0.5, fillOpacity: 0.75 }
      }),
      "string",
      new Request("https://example.test/style-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const htmlElement = host.querySelector("div")!;
    const svgPath = host.querySelector("path")!;
    const serverHtmlElement = htmlElement;
    const serverSvgPath = svgPath;
    const root = runtime.hydrate(() => renderClient({
      htmlStyle: {
        width: 20,
        opacity: 0.5,
        "--gap": 3,
        "line-height": 1.6,
        aspectRatio: 1.75,
        order: 3
      },
      svgStyle: { opacity: 0.8, fillOpacity: 0.9 }
    }), host);

    expect(host.querySelector("div")).toBe(serverHtmlElement);
    expect(host.querySelector("path")).toBe(serverSvgPath);
    expect(htmlElement.style.width).toBe("20px");
    expect(htmlElement.style.opacity).toBe("0.5");
    expect(htmlElement.style.getPropertyValue("--gap")).toBe("3");
    expect(htmlElement.style.getPropertyValue("line-height")).toBe("1.6");
    expect(htmlElement.style.getPropertyValue("aspect-ratio")).toBe("1.75 / 1");
    expect(htmlElement.style.getPropertyValue("order")).toBe("3");
    expect(svgPath.style.opacity).toBe("0.8");
    expect(svgPath.style.fillOpacity).toBe("0.9");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("mounts and updates dynamic content inside nested template contents", () => {
    const render = compileRender(
      "export function App(props) { return <main><template><template><span>{props.label}</span></template></template></main> }"
    );
    const label = createStateValue("first");
    const host = document.createElement("div");
    document.body.append(host);

    const root = runtime.mount(() => render({
      get label() { return label.value; }
    }), host);

    const outerTemplate = host.querySelector("main > template") as HTMLTemplateElement;
    const innerTemplate = outerTemplate.content.querySelector("template") as HTMLTemplateElement;
    const span = innerTemplate.content.querySelector("span")!;
    const text = span.firstChild;

    expect(span.textContent).toBe("first");
    label.value = "updated";
    expect(span.textContent).toBe("updated");
    expect(span.firstChild).toBe(text);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps JSX attribute aliases consistent between SSR and HTML/SVG DOM updates", async () => {
    const source =
      "export function App(props) { return <><label htmlFor={props.target}>Name</label><input id={props.target} readOnly={props.readOnly} /><div tabIndex={props.htmlTabIndex}>HTML</div><svg><g tabIndex={props.svgTabIndex}></g></svg></> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({
        target: "field",
        readOnly: true,
        htmlTabIndex: 1,
        svgTabIndex: 2
      }),
      "string",
      new Request("https://example.test/attribute-aliases")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const label = host.querySelector("label")!;
    const input = host.querySelector("input")!;
    const htmlDiv = host.querySelector("div")!;
    const svgGroup = host.querySelector("g")!;
    const root = runtime.hydrate(() => renderClient({
      target: "field-updated",
      readOnly: false,
      htmlTabIndex: 5,
      svgTabIndex: 6
    }), host);

    expect(label.getAttribute("for")).toBe("field-updated");
    expect(input.readOnly).toBe(false);
    expect(input.hasAttribute("readonly")).toBe(false);
    expect(htmlDiv.getAttribute("tabindex")).toBe("5");
    expect(Array.from(htmlDiv.attributes).some(attribute =>
      attribute.name === "tabIndex"
    )).toBe(false);
    expect(svgGroup.getAttribute("tabindex")).toBe("6");
    expect(svgGroup.hasAttribute("tabIndex")).toBe(false);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("applies streamed Await patches inside nested template contents", async () => {
    const source =
      'export function App(props) { return <main><template><template><Await value={props.value} fallback="Loading...">{({ result }) => <strong>{result}</strong>}</Await></template></template></main> }';
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);

    let resolveServer!: (value: string) => void;
    let resolveClient!: (value: string) => void;
    const serverPromise = new Promise<string>(resolve => { resolveServer = resolve; });
    const clientPromise = new Promise<string>(resolve => { resolveClient = resolve; });
    const response = renderToServer(
      () => renderServer({ value: serverPromise }),
      "stream",
      new Request("https://example.test/nested-template-await")
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const shell = await reader.read();
    const host = document.createElement("div");
    host.innerHTML = decoder.decode(shell.value);
    // Scripts parsed through innerHTML are inert in jsdom. The browser bootstrap
    // removes itself before hydration in a real streamed document.
    host.querySelector("script[data-vynn-async-bootstrap]")?.remove();
    document.body.append(host);

    const outerTemplate = host.querySelector("main > template") as HTMLTemplateElement;
    const innerTemplate = outerTemplate.content.querySelector("template") as HTMLTemplateElement;
    expect(innerTemplate.content.textContent).toContain("Loading...");

    const root = runtime.hydrate(() => renderClient({ value: clientPromise }), host);
    resolveServer("server nested result");
    const chunks: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(decoder.decode(next.value));
    }
    expect(chunks.join("")).toContain("data-vynn-async-patch");
    host.insertAdjacentHTML("beforeend", chunks.join(""));
    // The completion marker is removed by the bootstrap script in browsers.
    host.querySelector("template[data-vynn-async-complete]")?.remove();

    const patchTemplate = host.querySelector(
      'template[data-vynn-async-patch]'
    ) as HTMLTemplateElement;
    const serverStrong = patchTemplate.content.querySelector("strong")!;
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(innerTemplate.content.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.textContent).toBe("server nested result");

    resolveClient("server nested result");
    await clientPromise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(innerTemplate.content.querySelector("strong")).toBe(serverStrong);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates static direct table rows through an explicit tbody", async () => {
    const source =
      "export function App(props) { return <table><tr title={props.title}><td>{props.label}</td></tr></table> }";
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);
    const response = await renderToServer(
      () => renderServer({ title: "server title", label: "server label" }),
      "string",
      new Request("https://example.test/static-table-row")
    );

    expect(response.body).toContain("<table><tbody><tr");
    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const table = host.querySelector("table")!;
    const tbody = table.querySelector("tbody")!;
    const row = tbody.querySelector("tr")!;
    const cell = row.querySelector("td")!;
    const text = cell.firstChild;

    const root = runtime.hydrate(() => renderClient({
      title: "client title",
      label: "client label"
    }), host);

    expect(host.querySelector("table")).toBe(table);
    expect(table.querySelector("tbody")).toBe(tbody);
    expect(tbody.querySelector("tr")).toBe(row);
    expect(row.getAttribute("title")).toBe("client title");
    expect(cell.textContent).toBe("client label");
    expect(cell.firstChild).toBe(text);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("passes compiled JSX values through component props in CSR and SSR", async () => {
    const source =
      "export function App(props) { return <Child icon={<svg><title>{props.label}</title><path d='M0 0' /></svg>} /> }";
    const program = compileJSXToIR(source, "component-jsx-prop.tsx");
    const generatedDOM = generateDOMExpression(program, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const generatedSSR = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });

    const Child = (props: Record<string, unknown>) => props.icon as RenderValue;
    const label = createStateValue("client icon");
    const renderDOM = new Function(
      "$",
      "Child",
      "props",
      generatedDOM.templateDeclarations.join("\n") +
        "\nreturn () => (" + generatedDOM.expression + ");"
    )(runtime, Child, {
      get label() { return label.value; }
    }) as () => RenderValue;

    const host = document.createElement("div");
    document.body.append(host);
    const root = runtime.mount(renderDOM, host);
    const svg = host.querySelector("svg")!;
    const title = svg.querySelector("title")!;
    const titleText = title.firstChild;

    expect(title.textContent).toBe("client icon");
    label.value = "updated icon";
    expect(title.textContent).toBe("updated icon");
    expect(title.firstChild).toBe(titleText);

    const serverStream = new Function(
      "$",
      "Child",
      "props",
      "return " + generatedSSR + ";"
    )(serverRuntime, Child, { label: "server icon" }) as AsyncIterable<SSRStreamChunk>;
    const response = await renderToServer(
      () => serverStream,
      "string",
      new Request("https://example.test/component-jsx-prop")
    );
    expect(response.body).toContain("<svg>");
    const serverHost = document.createElement("div");
    serverHost.innerHTML = response.body;
    expect(serverHost.querySelector("title")?.textContent).toBe("server icon");
    expect(response.body).toContain('<path d="M0 0"></path>');

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("lowers JSX nested inside component prop expressions and spreads", () => {
    expect(() => compileJSXToIR(
      "export function App(props) { return <Child icon={props.icon || <svg />} /> }"
    )).not.toThrow();

    expect(() => compileJSXToIR(
      "export function App() { return <Child {...{ icon: <svg /> }} /> }"
    )).not.toThrow();

    expect(() => compileJSXToIR(
      "export function App() { return <div title={<span />} /> }"
    )).toThrow(/JSX values cannot be assigned to intrinsic DOM attributes/);
  });

  it("hydrates an initial Catch fallback when an async state rejects before Await renders", async () => {
    const source = [
      "export function App(props) {",
      "  return <Catch fallback={({ error }) => <strong id='caught'>{error.message}</strong>}>",
      "    <Await fallback={<div id='loading'>Loading</div>}>",
      "      <div id='resolved'>{props.count.value}</div>",
      "    </Await>",
      "  </Catch>;",
      "}"
    ].join("\n");
    const renderClient = compileRender(source);
    const renderServer = compileServerRender(source);

    const createRejectedCount = () => {
      const refresh = $state(0);
      const throwError = () => {
        throw new Error("async initializer failure");
      };
      return $state(async () => {
        throwError();
        refresh.value;
        await Promise.resolve();
        return 0;
      });
    };

    const serverCount = createRejectedCount();
    // Ensure the async initializer has rejected before the server first pulls
    // the Await child iterator. This exercises the initial-shell Catch path.
    await new Promise(resolve => setTimeout(resolve, 0));

    const response = renderToServer(
      () => renderServer({ count: serverCount }),
      "stream",
      new Request("https://example.test/catch-initial-resource-rejection")
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      html += decoder.decode(next.value);
    }

    expect(html).toContain("<!--vynn:catch-->");
    expect(html).toContain("vynn-catch-error:");
    expect(html).toContain('<strong id="caught">');
    expect(html).toContain("async initializer failure");
    expect(html).not.toContain('id="loading"');

    const host = document.createElement("div");
    host.innerHTML = html;
    // This test consumes the complete stream, including transport scripts that
    // the browser executes/removes before hydration in a real document.
    host.querySelectorAll("script[data-vynn-async-bootstrap], script[data-vynn-async-complete]")
      .forEach(script => script.remove());
    document.body.append(host);
    const serverFallback = host.querySelector("#caught")!;
    expect(serverFallback).not.toBeNull();

    const clientCount = createRejectedCount();
    await new Promise(resolve => setTimeout(resolve, 0));
    const root = runtime.hydrate(
      () => renderClient({ count: clientCount }),
      host
    );

    expect(host.querySelector("#caught")).toBe(serverFallback);
    expect(host.querySelector("#caught")?.textContent).toBe("async initializer failure");
    expect(host.querySelector("#loading")).toBeNull();

    root.dispose();
    expect(host.querySelector("#caught")).toBeNull();
  });

  it("hydrates Catch-wrapped Await children without replacing server DOM", async () => {
    const source =
      "export function App(props) { return <Catch fallback={<div id='caught'>Error</div>}>" +
      "<Await fallback={<i>Loading</i>}><section id='server-child'><strong>{props.label}</strong></section></Await>" +
      "</Catch> }";
    const renderClient = compileRender(source);
    const renderServer = compileServerRender(source);
    const response = await renderToServer(
      () => renderServer({ label: "server label" }),
      "string",
      new Request("https://example.test/catch-await-hydration")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);
    const serverSection = host.querySelector("#server-child")!;
    const serverStrong = serverSection.querySelector("strong")!;

    const root = runtime.hydrate(
      () => renderClient({ label: "client label" }),
      host
    );

    expect(host.querySelector("#server-child")).toBe(serverSection);
    expect(host.querySelector("#server-child strong")).toBe(serverStrong);
    expect(serverStrong.textContent).toBe("client label");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("lowers JSX returned from Catch fallback callbacks for CSR and SSR", async () => {
    const source = [
      "export function App(props) {",
      "  return <Catch fallback={({ error, reset }) => (",
      '    <section id="caught"><strong>{error.message}</strong>',
      '      <button onClick={reset}>Retry</button></section>',
      "  )}>",
      "    <props.Broken />",
      "  </Catch>;",
      "}"
    ].join("\n");

    const renderClient = compileRender(source);
    const host = document.createElement("div");
    document.body.append(host);
    const root = runtime.mount(
      () => renderClient({
        Broken: () => { throw new Error("client failure"); }
      }),
      host
    );

    expect(host.querySelector("#caught strong")?.textContent).toBe("client failure");
    expect(host.querySelector("#caught button")?.textContent).toBe("Retry");

    const renderServer = compileServerRender(source);
    const response = await renderToServer(
      () => renderServer({
        Broken: () => { throw new Error("server failure"); }
      }),
      "string",
      new Request("https://example.test/catch-jsx-callback")
    );
    const serverHost = document.createElement("div");
    serverHost.innerHTML = response.body;
    expect(serverHost.querySelector("#caught strong")?.textContent).toBe("server failure");
    expect(serverHost.querySelector("#caught button")?.textContent).toBe("Retry");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("streams JSX Catch fallbacks for errors thrown after Await resumes", async () => {
    const source = [
      "export function App(props) {",
      "  return <Catch fallback={({ error }) => <strong id='caught'>{error.message}</strong>}>",
      "    <Await fallback={<div>Count: -</div>}>",
      "      <div>Count: {props.count.value}</div>",
      "      <Await fallback={<div>Count2: -</div>}>",
      "        <div>Count2: {props.count2.value}</div>",
      "      </Await>",
      "      {props.throwError()}",
      "    </Await>",
      "  </Catch>;",
      "}"
    ].join("\n");

    const renderServer = compileServerRender(source);
    let resolveCount!: (value: number) => void;
    let resolveCount2!: (value: number) => void;
    const countPromise = new Promise<number>(resolve => { resolveCount = resolve; });
    const count2Promise = new Promise<number>(resolve => { resolveCount2 = resolve; });
    const response = renderToServer(
      () => renderServer({
        count: $state(async () => await countPromise),
        count2: $state(async () => await count2Promise),
        throwError: () => { throw new Error("deferred JSX failure"); }
      }),
      "stream",
      new Request("https://example.test/compiled-catch-deferred-await")
    );

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const shell = await reader.read();
    expect(decoder.decode(shell.value)).toContain("Count: -");

    resolveCount(0);
    const caughtPatch = await reader.read();
    expect(caughtPatch.done).toBe(false);
    const caughtHTML = decoder.decode(caughtPatch.value);
    expect(caughtHTML).toContain('<strong id="caught">');
    expect(caughtHTML).toContain("deferred JSX failure");

    resolveCount2(2);
    const tail: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      tail.push(decoder.decode(next.value));
    }
    expect(tail.join("")).toContain("data-vynn-async-complete");
  });

  it("hydrates a streamed Catch fallback instead of treating it as Await children", async () => {
    const source = [
      "export function App(props) {",
      "  return <Catch fallback={({ error }) => <strong id='caught'>{error.message}</strong>}>",
      "    <Await fallback={<div>Count: -</div>}>",
      "      <div>Count: {props.count.value}</div>",
      "      <Await fallback={<div>Count2: -</div>}>",
      "        <div>Count2: {props.count2.value}</div>",
      "      </Await>",
      "      {props.throwError()}",
      "    </Await>",
      "  </Catch>;",
      "}"
    ].join("\n");
    const renderServer = compileServerRender(source);
    const renderClient = compileRender(source);

    let resolveServerCount!: (value: number) => void;
    let resolveServerCount2!: (value: number) => void;
    const serverCount = new Promise<number>(resolve => { resolveServerCount = resolve; });
    const serverCount2 = new Promise<number>(resolve => { resolveServerCount2 = resolve; });
    const response = renderToServer(
      () => renderServer({
        count: $state(async () => await serverCount),
        count2: $state(async () => await serverCount2),
        throwError: () => { throw new Error("deferred hydration failure"); }
      }),
      "stream",
      new Request("https://example.test/catch-await-stream-hydration")
    );

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const shell = await reader.read();
    expect(shell.done).toBe(false);
    expect(decoder.decode(shell.value)).toContain("Count: -");

    const host = document.createElement("div");
    host.innerHTML = decoder.decode(shell.value);
    document.body.append(host);

    let clientThrows = 0;
    const clientCount = new Promise<number>(() => undefined);
    const clientCount2 = new Promise<number>(() => undefined);
    const root = runtime.hydrate(() => renderClient({
      count: $state(async () => await clientCount),
      count2: $state(async () => await clientCount2),
      throwError: () => {
        clientThrows++;
        throw new Error("client child should not be rendered after the server Catch patch");
      }
    }), host);

    resolveServerCount(0);
    const caughtPatch = await reader.read();
    expect(caughtPatch.done).toBe(false);
    const caughtHTML = decoder.decode(caughtPatch.value);
    expect(caughtHTML).toContain('data-vynn-async-kind="caught"');
    expect(caughtHTML).toContain("deferred hydration failure");

    host.insertAdjacentHTML("beforeend", caughtHTML);
    expect(runtime.applyAsyncPatches(host)).toBe(1);
    expect(host.querySelector("#caught")?.textContent).toBe("deferred hydration failure");
    expect(clientThrows).toBe(0);

    resolveServerCount2(2);
    const tail: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      tail.push(decoder.decode(next.value));
    }
    expect(tail.join("")).toContain("data-vynn-async-complete");

    host.querySelector("script[data-vynn-async-bootstrap]")?.remove();
    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps function parameter initializers and class heritage in the outer row scope", () => {
    const render = compileRender(
      'export function App(props) { return <ul>{props.items.map((item) => <li>{(() => { function nested(value = item.label) { var item = { label: "local" }; return value; } const Local = class item extends item.Base {}; return nested() + ":" + Local.name; })() + ":" + item.label}</li>)}</ul> }'
    );
    const host = document.createElement("div");
    document.body.append(host);

    const Base = class {};
    const root = runtime.mount(
      () => render({ items: [
        { label: "outer-a", Base },
        { label: "outer-b", Base }
      ] }),
      host
    );

    expect(Array.from(host.querySelectorAll("li")).map(row => row.textContent)).toEqual([
      "outer-a:item:outer-a",
      "outer-b:item:outer-b"
    ]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("passes conditional JSX component props through CSR updates and SSR", async () => {
    const source =
      "export function App(props) { return <Child content={props.visible ? <strong>{props.label}</strong> : <em>hidden</em>} /> }";
    const program = compileJSXToIR(source, "component-conditional-prop.tsx");
    const domProgram = generateDOMExpression(program, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const ssrProgram = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });
    const Child = (props: Record<string, unknown>) => props.content as RenderValue;
    const visible = createStateValue(true);
    const label = createStateValue("visible branch");
    const renderDOM = new Function(
      "$",
      "Child",
      "props",
      domProgram.templateDeclarations.join("\n") +
        "\nreturn () => (" + domProgram.expression + ");"
    )(runtime, Child, {
      get visible() { return visible.value; },
      get label() { return label.value; }
    }) as () => RenderValue;

    const host = document.createElement("div");
    document.body.append(host);
    const root = runtime.mount(renderDOM, host);
    const strong = host.querySelector("strong")!;
    const text = strong.firstChild;

    expect(strong.textContent).toBe("visible branch");
    label.value = "updated branch";
    expect(strong.textContent).toBe("updated branch");
    expect(strong.firstChild).toBe(text);

    visible.value = false;
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("hidden");
    visible.value = true;
    expect(host.querySelector("strong")?.textContent).toBe("updated branch");

    const serverStream = new Function(
      "$",
      "Child",
      "props",
      "return " + ssrProgram + ";"
    )(serverRuntime, Child, { visible: false, label: "server branch" }) as AsyncIterable<SSRStreamChunk>;
    const response = await renderToServer(
      () => serverStream,
      "string",
      new Request("https://example.test/component-conditional-prop")
    );
    const serverHost = document.createElement("div");
    serverHost.innerHTML = response.body;
    expect(serverHost.querySelector("em")?.textContent).toBe("hidden");
    expect(serverHost.querySelector("strong")).toBeNull();

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("passes mapped JSX component props through keyed CSR updates and SSR", async () => {
    const source =
      "export function App(props) { return <Child content={props.items.map((item) => <li key={item.id}>{item.label}</li>)} /> }";
    const program = compileJSXToIR(source, "component-map-prop.tsx");
    const domProgram = generateDOMExpression(program, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const ssrProgram = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });
    const Child = (props: Record<string, unknown>) => props.content as RenderValue;
    const initial = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" }
    ];
    const items = createStateValue(initial);
    const renderDOM = new Function(
      "$",
      "Child",
      "props",
      domProgram.templateDeclarations.join("\n") +
        "\nreturn () => (" + domProgram.expression + ");"
    )(runtime, Child, {
      get items() { return items.value; }
    }) as () => RenderValue;

    const host = document.createElement("div");
    document.body.append(host);
    const root = runtime.mount(renderDOM, host);
    const original = Array.from(host.querySelectorAll("li"));
    expect(original.map(node => node.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);

    items.value = [initial[2]!, initial[0]!, initial[1]!];
    const reordered = Array.from(host.querySelectorAll("li"));
    expect(reordered).toEqual([original[2], original[0], original[1]]);
    expect(reordered.map(node => node.textContent)).toEqual(["Gamma", "Alpha", "Beta"]);

    const serverStream = new Function(
      "$",
      "Child",
      "props",
      "return " + ssrProgram + ";"
    )(serverRuntime, Child, { items: initial }) as AsyncIterable<SSRStreamChunk>;
    const response = await renderToServer(
      () => serverStream,
      "string",
      new Request("https://example.test/component-map-prop")
    );
    const serverHost = document.createElement("div");
    serverHost.innerHTML = response.body;
    expect(Array.from(serverHost.querySelectorAll("li")).map(node => node.textContent))
      .toEqual(["Alpha", "Beta", "Gamma"]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("passes arrays of JSX component props through CSR and SSR", async () => {
    const source =
      "export function App() { return <Child content={[<strong>one</strong>, <em>two</em>]} /> }";
    const program = compileJSXToIR(source, "component-array-prop.tsx");
    const domProgram = generateDOMExpression(program, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const ssrProgram = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });
    const Child = (props: Record<string, unknown>) => props.content as RenderValue;
    const renderDOM = new Function(
      "$",
      "Child",
      domProgram.templateDeclarations.join("\n") +
        "\nreturn () => (" + domProgram.expression + ");"
    )(runtime, Child) as () => RenderValue;

    const host = document.createElement("div");
    document.body.append(host);
    const root = runtime.mount(renderDOM, host);
    expect(host.textContent).toBe("onetwo");
    expect(host.querySelector("strong")?.textContent).toBe("one");
    expect(host.querySelector("em")?.textContent).toBe("two");

    const serverStream = new Function(
      "$",
      "Child",
      "return " + ssrProgram + ";"
    )(serverRuntime, Child) as AsyncIterable<SSRStreamChunk>;
    const response = await renderToServer(
      () => serverStream,
      "string",
      new Request("https://example.test/component-array-prop")
    );
    const serverHost = document.createElement("div");
    serverHost.innerHTML = response.body;
    expect(serverHost.textContent).toContain("onetwo");
    expect(serverHost.querySelector("strong")?.textContent).toBe("one");
    expect(serverHost.querySelector("em")?.textContent).toBe("two");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("round trips a compiled identifier ref through Portal SSR and hydration", async () => {
    const source =
      "export function App() { let portalTarget; return <><aside ref={portalTarget}></aside><Portal mount={portalTarget}><strong>Dialog</strong></Portal></>; }";
    const program = compileJSXToIR(source, "portal-roundtrip.tsx");

    const domProgram = generateDOMExpression(program, {
      runtimeIdentifier: "$",
      templatePrefix: "$template",
      variablePrefix: "$local"
    });
    const renderDOMBody = domProgram.templateDeclarations.join("\n") +
      "\nlet portalTarget; return () => (" + domProgram.expression + ");";
    const renderDOM = new Function("$", "Portal", renderDOMBody)(
      runtime,
      runtime.Portal
    ) as () => RenderValue;

    const ssrExpression = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });
    const renderSSR = new Function(
      "$",
      "Portal",
      "let portalTarget; return () => (" + ssrExpression + ");"
    )(serverRuntime, serverRuntime.Portal) as () => AsyncIterable<SSRStreamChunk>;

    const response = await renderToServer(
      () => renderSSR(),
      "string",
      new Request("https://example.test/portal-roundtrip")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    document.body.append(host);

    const target = host.querySelector<HTMLElement>("[data-vynn-portal-target]")!;
    const transport = host.querySelector<HTMLTemplateElement>("template[data-vynn-portal]")!;
    expect(target).toBeTruthy();
    expect(transport).toBeTruthy();
    expect(transport.content.querySelector("strong")?.textContent).toBe("Dialog");

    // Simulate the server-emitted bootstrap script. jsdom intentionally keeps
    // scripts inserted through innerHTML inert.
    target.appendChild(transport.content);
    transport.remove();

    const root = runtime.hydrate(renderDOM, host);
    expect(target.querySelector("strong")?.textContent).toBe("Dialog");
    expect(target.textContent).toBe("Dialog");
    expect(host.querySelector("script[data-vynn-portal-bootstrap]")).toBeNull();
    expect(host.querySelector("template[data-vynn-portal-complete]")).toBeNull();

    root.dispose();
    expect(target.textContent).toBe("");
    expect(host.childNodes).toHaveLength(0);
  });

  it("lowers JSX under TypeScript assertion and parenthesis wrappers", async () => {
    const source =
      'export function App(props) { return <main><Await value={props.value} fallback={(<span id="stream-fallback">Loading</span>) as unknown as AsyncSSRChunkSource}>{({ result }: { result: string }) => ((<strong>{result}</strong>) satisfies AsyncSSRChunkSource)}</Await></main> }';
    const render = compileServerRender(source);
    const response = await renderToServer(
      () => render({ value: Promise.resolve("type-wrapped result") }),
      "string",
      new Request("https://example.test/typescript-jsx-wrappers")
    );

    const host = document.createElement("div");
    host.innerHTML = response.body;
    const patch = host.querySelector(
      "template[data-vynn-async-patch]"
    ) as HTMLTemplateElement | null;
    expect(host.querySelector("#stream-fallback")?.textContent).toBe("Loading");
    expect(patch?.content.querySelector("strong")?.textContent)
      .toBe("type-wrapped result");
  });

  it("recognizes multiline render-prop children with JSX indentation whitespace", async () => {
    const source = `
      export function App(props) {
        return (
          <main>
            <Await
              value={props.value}
              fallback={<span id="pending">Loading</span>}
            >
              {({ result }) => (
                <section>
                  <strong>{result}</strong>
                </section>
              )}
            </Await>
          </main>
        );
      }
    `;
    const program = compileJSXToIR(source, "multiline-render-prop.tsx");
    const generated = generateSSRExpression(program, {
      runtimeIdentifier: "$",
      variablePrefix: "$ssr"
    });

    expect(generated).not.toContain("jsxDEV");
    expect(generated).toContain("children:({ result }) => (async function*(){");
    expect(generated).toContain("renderValueToAsyncChunks");
    const render = compileServerRender(source);
    const response = await renderToServer(
      () => render({ value: Promise.resolve("multiline result") }),
      "string",
      new Request("https://example.test/multiline-render-prop")
    );
    const host = document.createElement("div");
    host.innerHTML = response.body;
    const patch = host.querySelector(
      "template[data-vynn-async-patch]"
    ) as HTMLTemplateElement | null;
    expect(patch?.content.querySelector("strong")?.textContent).toBe("multiline result");
  });

});
