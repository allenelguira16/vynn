// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $insert } from "../../src/render/$insert";
import { setDOMAttributeValue } from "../../src/render/$attr";
import { $state } from "../../src/reactivity/state";
import type { JSX } from "../../src/types/jsx";

describe("render/$insert.ts", () => {
  it("updates scalar text in place and retains the same Text node", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>("first");
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    const text = element.firstChild;
    expect(text).toBeInstanceOf(Text);
    expect(text?.textContent).toBe("first");

    value.value = "second";

    expect(element.firstChild).toBe(text);
    expect(text?.textContent).toBe("second");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("switches between text and node content without leaving stale nodes", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>("before");
    let element!: HTMLDivElement;
    const child = document.createElement("span");
    child.textContent = "inside";

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    const firstText = element.firstChild;

    value.value = child;
    expect(element.firstChild).toBe(child);
    expect(firstText?.parentNode).toBeNull();

    value.value = "after";
    expect(element.childNodes).toHaveLength(1);
    expect(element.firstChild).toBeInstanceOf(Text);
    expect(element.textContent).toBe("after");
    expect(child.parentNode).toBeNull();

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("inserts multiple dynamic children before the supplied anchor", () => {
    const container = document.createElement("div");
    const label = $state("first");
    let element!: HTMLDivElement;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, () => label.value, anchor);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(2);
    expect(element.firstChild?.textContent).toBe("first");
    expect(element.lastChild).toBe(anchor);

    label.value = "second";
    expect(element.firstChild?.textContent).toBe("second");
    expect(element.lastChild).toBe(anchor);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("keeps a title as one reusable text node and removes it when empty", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>(["Vynn", " title"]);
    let title!: HTMLTitleElement;

    const unmount = renderToDOM(() => {
      const root = document.createElement("head");
      title = document.createElement("title");
      $insert(title, () => value.value);
      root.append(title);
      return root;
    }, container);

    expect(title.childNodes).toHaveLength(1);
    expect(title.textContent).toBe("Vynn title");

    const initialText = title.firstChild;
    value.value = ["Updated", " title"];

    expect(title.childNodes).toHaveLength(1);
    expect(title.firstChild).toBe(initialText);
    expect(title.textContent).toBe("Updated title");

    value.value = [];
    expect(title.childNodes).toHaveLength(0);

    value.value = "Back";
    expect(title.textContent).toBe("Back");
    expect(title.firstChild).not.toBe(initialText);

    unmount();
  });

  it("keeps RAWTEXT children in one reusable text node", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>(['const marker = "<tag>&";', " initial"]);
    let script!: HTMLScriptElement;

    const unmount = renderToDOM(() => {
      script = document.createElement("script");
      $insert(script, () => value.value);
      return script;
    }, container);

    expect(script.childNodes).toHaveLength(1);
    const text = script.firstChild;
    expect(text).toBeInstanceOf(Text);
    expect(script.textContent).toBe('const marker = "<tag>&"; initial');

    value.value = ['const marker = "<updated>&";'];
    expect(script.childNodes).toHaveLength(1);
    expect(script.firstChild).toBe(text);
    expect(script.textContent).toBe('const marker = "<updated>&";');

    value.value = [];
    expect(script.childNodes).toHaveLength(0);

    unmount();
  });

  it("rejects element nodes in RAWTEXT insertion", () => {
    const container = document.createElement("div");
    const element = document.createElement("script");
    const child = document.createElement("span");
    child.textContent = "not raw text";

    expect(() => renderToDOM(() => {
      $insert(element, child);
      return element;
    }, container)).toThrow("[vynn]: Raw-text elements only support text children.");
  });

  it("reconciles dynamic node lists when they grow and shrink", () => {
    const container = document.createElement("div");
    const first = document.createElement("i");
    const second = document.createElement("b");
    const third = document.createElement("strong");
    const fourth = document.createElement("em");
    const value = $state<JSX.Element>([first, second]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    expect([...element.childNodes]).toEqual([first, second]);

    const nextFirst = document.createElement("b");
    value.value = [nextFirst, third, fourth];
    expect([...element.childNodes]).toEqual([nextFirst, third, fourth]);

    const last = document.createElement("em");
    value.value = [last];
    expect([...element.childNodes]).toEqual([last]);

    value.value = [];
    expect(element.childNodes).toHaveLength(0);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("treats nullish and false children as empty text content", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>(null);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(1);
    expect(element.textContent).toBe("");

    value.value = false;
    expect(element.childNodes).toHaveLength(1);
    expect(element.textContent).toBe("");

    value.value = 0;
    expect(element.textContent).toBe("0");

    value.value = undefined;
    expect(element.textContent).toBe("");

    unmount();
  });

  it("rejects children when raw HTML is already assigned", () => {
    const element = document.createElement("div");
    setDOMAttributeValue(element, "html", "<strong>raw</strong>");

    expect(() => $insert(element, "child")).toThrow(
      "[vynn]: An element cannot have both the `html` prop and children.",
    );
  });

  it("inserts and reconciles reactive children in template.content", () => {
    const container = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("b");
    const replacement = document.createElement("i");
    const value = $state<JSX.Element>([first, second]);
    let template!: HTMLTemplateElement;

    const unmount = renderToDOM(() => {
      template = document.createElement("template");
      $insert(template, () => value.value);
      return template;
    }, container);

    expect(template.childNodes).toHaveLength(0);
    expect([...template.content.childNodes]).toEqual([first, second]);

    value.value = [replacement, second];
    expect([...template.content.childNodes]).toEqual([replacement, second]);
    expect(first.parentNode).toBeNull();

    unmount();
    expect(template.content.childNodes).toHaveLength(0);
  });

  it("checks template.content before assigning raw HTML", () => {
    const template = document.createElement("template");
    template.innerHTML = "<span>existing child</span>";

    expect(() => setDOMAttributeValue(template, "html", "<b>raw</b>")).toThrow(
      "[vynn]: An element cannot have both the html prop and children.",
    );
  });

  it("inserts reactive children before a template content slot anchor", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>([
      document.createElement("span"),
      document.createElement("b"),
    ]);
    const anchor = document.createComment("$v~slot");
    let template!: HTMLTemplateElement;

    const unmount = renderToDOM(() => {
      template = document.createElement("template");
      template.content.append(anchor);
      $insert(template, () => value.value, "slot");
      return template;
    }, container);

    const [first, second] = [...template.content.childNodes];
    expect([...template.content.childNodes]).toEqual([first, second, anchor]);

    const replacement = document.createElement("i");
    value.value = [replacement, second as Element];
    expect([...template.content.childNodes]).toEqual([replacement, second, anchor]);

    unmount();
    expect([...template.content.childNodes]).toEqual([anchor]);
  });

  it("returns an idempotent cleanup that removes its rendered nodes", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let cleanup!: () => void;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      cleanup = $insert(element, document.createElement("span")) as () => void;
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(1);

    cleanup();
    cleanup();

    expect(element.childNodes).toHaveLength(0);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

});
