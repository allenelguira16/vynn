// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { $state, $store, createOwner, getOwner, isPending, onDestroy, onMount, runWithOwner } from "@vynn/reactivity";
import { NotReadyError, reportPendingRead } from "@vynn/reactivity/internal";
import { getRenderHost } from "@vynn/render/internal";
import { $attr } from "@vynn/render";
import { $insert } from "@vynn/render";
import { $on } from "@vynn/render";
import { $staticTemplate, $template } from "@vynn/render";
import { $if } from "@vynn/render";
import { $cmpnt } from "@vynn/render";
import type { Renderable } from "@vynn/render";
import { $for } from "@vynn/render";
import { $nodes } from "@vynn/render";
import { lazy } from "../../vynn/src/lazy";

import { renderToDOM } from "../src/render-to-dom";
import { Await } from "../../vynn/src/await";

afterEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("@vynn/client renderToDOM", () => {
  it("mounts dynamic content and explicitly disposes reactive ranges", () => {
    const target = document.createElement("div");
    document.body.append(target);
    const text = $state("first");
    let root!: Element;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => text.value);
      return root;
    }, target);

    expect(target.firstElementChild).toBe(root);
    expect(root.textContent).toBe("first");

    text.value = "updated";
    expect(root.textContent).toBe("updated");

    unmount();
    expect(target.childNodes).toHaveLength(0);
    expect(() => unmount()).toThrow(/already been unmounted/);
  });

  it("keeps async fallback visible until every discovered child resource settles", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let finishFirst!: (value: string) => void;
    let finishSecond!: (value: string) => void;
    const firstPromise = new Promise<string>(resolve => {
      finishFirst = resolve;
    });
    const secondPromise = new Promise<string>(resolve => {
      finishSecond = resolve;
    });

    const unmount = renderToDOM(() => {
      const first = $state(() => firstPromise);
      const second = $state(() => secondPromise);
      const host = getRenderHost();
      if (!host.async) throw new Error("Client async-boundary support is missing.");

      return host.async.createBoundary(
        host.resolveChildren(() => "Loading"),
        () => host.resolveChildren(() => first.value + second.value),
        [firstPromise],
      );
    }, target);

    expect(target.textContent).toBe("Loading");

    finishFirst("first");
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("Loading");

    finishSecond("second");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("firstsecond");

    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("re-shows fallback for later pending reads when suspense is enabled", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let boundaryOwner!: ReturnType<typeof getOwner>;
    const unmount = renderToDOM(() => {
      boundaryOwner = getOwner();
      const host = getRenderHost();
      if (!host.async) throw new Error("Client async-boundary support is missing.");

      return host.async.createBoundary(
        [document.createTextNode("Loading") as unknown as object],
        () => [document.createTextNode("Ready") as unknown as object],
        [],
        undefined,
        true,
      );
    }, target);

    expect(target.textContent).toBe("Ready");

    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const childOwner = createOwner(boundaryOwner);

    runWithOwner(childOwner, () => {
      expect(reportPendingRead(pending)).toBe(true);
    });
    expect(target.textContent).toBe("Loading");

    finish();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("Ready");

    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("runs onMount only after the root DOM has been attached", () => {
    const target = document.createElement("div");
    document.body.append(target);
    const mounted = vi.fn();
    let root!: Element;

    function App() {
      root = document.createElement("main");
      onMount(() => {
        expect(target.contains(root)).toBe(true);
        mounted();
      });
      return root;
    }

    const unmount = renderToDOM(App, target);
    expect(mounted).toHaveBeenCalledOnce();
    unmount();
  });

  it("runs onDestroy and event disposers when the app is unmounted", () => {
    const target = document.createElement("div");
    document.body.append(target);
    const click = vi.fn();
    const destroy = vi.fn();
    let button!: HTMLButtonElement;

    function App() {
      button = document.createElement("button");
      $on(button, "click", click);
      onDestroy(destroy);
      return button;
    }

    const unmount = renderToDOM(App, target);
    button.click();
    expect(click).toHaveBeenCalledOnce();

    unmount();
    expect(destroy).toHaveBeenCalledOnce();
    button.click();
    expect(click).toHaveBeenCalledOnce();
  });

  it("clones compiled HTML templates and resolves compiler slot anchors", () => {
    const target = document.createElement("div");
    document.body.append(target);
    let root!: Element;

    const unmount = renderToDOM(() => {
      root = $template<Element>(
        '<section><span>static</span><!--$v~slot-1--></section>',
      )();
      $insert(root, "dynamic", "slot-1");
      return root;
    }, target);

    expect(root.localName).toBe("section");
    expect(root.querySelector("span")?.textContent).toBe("static");
    expect(root.textContent).toContain("dynamic");
    unmount();
  });

  it("creates SVG and foreignObject descendants in the correct namespaces", () => {
    const target = document.createElement("div");
    document.body.append(target);

    const unmount = renderToDOM(() => {
      const make = $staticTemplate(
        '<svg><circle cx="2" cy="2" r="1"></circle><foreignObject><div class="html-child"></div></foreignObject></svg>',
      );
      return make();
    }, target);

    const svg = target.querySelector("svg")!;
    const circle = target.querySelector("circle")!;
    const htmlChild = target.querySelector(".html-child")!;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(circle.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(htmlChild.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    unmount();
  });

  it("applies DOM properties, namespaced attributes, and raw HTML ownership", () => {
    const target = document.createElement("div");
    document.body.append(target);
    let input!: HTMLInputElement;
    let svg!: SVGElement;
    let raw!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      input = document.createElement("input");
      svg = document.createElementNS("http://www.w3.org/2000/svg", "use");
      raw = document.createElement("div");
      $attr(input, "value", "bound");
      $attr(input, "checked", true);
      $attr(svg, "xlinkHref", "#shape");
      $attr(raw, "html", "<strong>raw</strong>");
      return [input, svg, raw];
    }, target);

    expect(input.value).toBe("bound");
    expect(input.checked).toBe(true);
    expect(svg.getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#shape");
    expect(raw.innerHTML).toBe("<strong>raw</strong>");
    unmount();
  });

  it("rejects Document targets and leaves the static document untouched", () => {
    const originalRoot = document.documentElement;
    const originalHead = document.head;
    const originalBody = document.body;
    originalHead.innerHTML = "<title>Static document</title><meta name='description' content='Static'>";
    originalBody.innerHTML = "<div id='application-root'><p>Server app</p></div>";
    const title = originalHead.querySelector("title");
    const description = originalHead.querySelector("meta");
    const appRoot = originalBody.firstElementChild;

    expect(() => renderToDOM(
      () => document.createElement("main"),
      document as unknown as Element,
    )).toThrow(/document is not an application mount target/i);

    expect(document.documentElement).toBe(originalRoot);
    expect(document.head).toBe(originalHead);
    expect(document.body).toBe(originalBody);
    expect(originalHead.querySelector("title")).toBe(title);
    expect(title?.textContent).toBe("Static document");
    expect(originalHead.querySelector("meta")).toBe(description);
    expect(originalBody.firstElementChild).toBe(appRoot);
    expect(appRoot?.textContent).toBe("Server app");
  });

  it("resolves selector targets using a supplied Document", () => {
    const target = document.createElement("div");
    target.id = "mount";
    document.body.append(target);
    const unmount = renderToDOM(() => document.createElement("p"), "#mount", { document });
    expect(target.querySelector("p")).not.toBeNull();
    unmount();
  });

  it("mounts only the application into the static document body", () => {
    document.documentElement.innerHTML =
      '<head><title>Static title</title>' +
      '<meta name="description" content="Static description">' +
      '<link rel="icon" href="/static-icon.svg">' +
      '<script type="module" src="/client-entry.js"></script></head>' +
      "<body></body>";

    const html = document.documentElement;
    const head = document.head;
    const body = document.body;
    const title = head.querySelector("title")!;
    const titleText = title.firstChild;
    const description = head.querySelector('meta[name="description"]')!;
    const icon = head.querySelector('link[rel="icon"]')!;
    const clientEntry = head.querySelector("script")!;

    const unmount = renderToDOM(
      () => $staticTemplate("<main>Client application</main>")(),
      body,
    );

    const app = body.querySelector("main")!;
    expect(document.documentElement).toBe(html);
    expect(document.head).toBe(head);
    expect(document.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(title.firstChild).toBe(titleText);
    expect(title.textContent).toBe("Static title");
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(app.textContent).toBe("Client application");

    unmount();

    expect(document.documentElement).toBe(html);
    expect(document.head).toBe(head);
    expect(document.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(body.childNodes).toHaveLength(0);
  });


  it("does not remount a fragment sibling while another lazy sibling is pending", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    const dropdownRenders = vi.fn();
    const dropdownMounts = vi.fn();
    const dropdownDestroys = vi.fn();

    const Dropdowns = $cmpnt(() => {
      dropdownRenders();
      onMount(dropdownMounts);
      onDestroy(dropdownDestroys);
      return document.createTextNode("dropdowns");
    });
    const AsyncSibling = $cmpnt(() => document.createTextNode("async sibling"));

    let resolveDropdowns!: (module: { default: typeof Dropdowns }) => void;
    let resolveAsyncSibling!: (module: { default: typeof AsyncSibling }) => void;

    const LazyDropdowns = lazy(() => new Promise<{ default: typeof Dropdowns }>(resolve => {
      resolveDropdowns = resolve;
    }));
    const LazyAsyncSibling = lazy(() => new Promise<{ default: typeof AsyncSibling }>(resolve => {
      resolveAsyncSibling = resolve;
    }));

    // This is the structure emitted for component siblings in a JSX fragment.
    const unmount = renderToDOM(() => [
      $nodes(() => LazyDropdowns({})),
      $nodes(() => LazyAsyncSibling({})),
    ], target);

    expect(target.textContent).toBe("");
    expect(dropdownRenders).not.toHaveBeenCalled();

    resolveDropdowns({ default: Dropdowns });
    for (let index = 0; index < 8; index++) await Promise.resolve();

    expect(target.textContent).toBe("dropdowns");
    expect(dropdownRenders).toHaveBeenCalledOnce();
    expect(dropdownMounts).toHaveBeenCalledOnce();
    expect(dropdownDestroys).not.toHaveBeenCalled();

    resolveAsyncSibling({ default: AsyncSibling });
    for (let index = 0; index < 8; index++) await Promise.resolve();

    expect(target.textContent).toBe("dropdownsasync sibling");
    expect(dropdownRenders).toHaveBeenCalledOnce();
    expect(dropdownMounts).toHaveBeenCalledOnce();
    expect(dropdownDestroys).not.toHaveBeenCalled();

    unmount();
    expect(dropdownDestroys).toHaveBeenCalledOnce();
    expect(target.childNodes).toHaveLength(0);
  });

  it("holds a root-level lazy read and retries the initial mount after it settles", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    let ready = false;
    const unmount = renderToDOM(() => {
      if (!ready) throw new NotReadyError(pending);
      return document.createTextNode("root ready");
    }, target);

    expect(target.textContent).toBe("");
    ready = true;
    finish();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("root ready");
    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("retries a suspended child range without an Await boundary", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    let ready = false;
    const unmount = renderToDOM(() =>
      $if(
        () => true,
        () => () => {
          if (!ready) throw new NotReadyError(pending);
          return document.createTextNode("child ready");
        },
      ), target);

    expect(target.textContent).toBe("");
    ready = true;
    finish();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("child ready");
    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("retries Await children under fresh Owners after an async store read", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    type Page = { results: Array<{ name: string }> };
    const url = $state("/pokemon?page=1");
    const requests: Array<{
      url: string;
      resolve: (page: Page) => void;
    }> = [];
    const pokeDex = $store(() => {
      const requestedUrl = url.value;
      return new Promise<Page>(resolve => {
        requests.push({ url: requestedUrl, resolve });
      });
    });

    const unmount = renderToDOM(() => Await({
      fallback: () => $for(
        () => [1, 2, 3],
        number => {
          const row = document.createElement("p");
          row.textContent = number.value === 2 ? "loading..." : "";
          return row;
        },
      ),
      children: () => $for(
        () => pokeDex.results,
        pokemon => {
          const row = document.createElement("p");
          row.textContent = pokemon.value.name;
          return row;
        },
      ),
    }), target);

    expect(requests.map(request => request.url)).toEqual(["/pokemon?page=1"]);
    expect(target.textContent).toBe("loading...");

    requests[0]!.resolve({
      results: [{ name: "bulbasaur" }, { name: "ivysaur" }],
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("bulbasaurivysaur");

    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("preserves component-local async state across stacked Await fallbacks", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let resolveComponent!: (value: string) => void;
    let resolveNested!: (value: string) => void;
    const componentRuns = vi.fn();
    const componentDestroyed = vi.fn();
    const component = $cmpnt(() => {
      componentRuns();
      const message = $state(() => new Promise<string>(resolve => {
        resolveComponent = resolve;
      }));
      onDestroy(componentDestroyed);

      const element = document.createElement("div");
      element.append(document.createComment("$vcomponent-message"));
      $insert(element, () => message.value, "component-message", false);
      return element;
    });
    const nestedMessage = $state(() => new Promise<string>(resolve => {
      resolveNested = resolve;
    }));

    const unmount = renderToDOM(() => Await({
      fallback: () => document.createTextNode("outer loading"),
      children: () => {
        const section = document.createElement("section");
        $insert(section, component({}));
        $insert(section, () => Await({
          fallback: () => document.createTextNode("inner loading"),
          children: () => nestedMessage.value,
        }));
        return section;
      },
    }), target);

    expect(target.textContent).toBe("outer loading");
    expect(componentRuns).toHaveBeenCalledTimes(1);
    expect(componentDestroyed).not.toHaveBeenCalled();

    resolveComponent("hello component");
    for (let index = 0; index < 8; index++) await Promise.resolve();

    expect(target.textContent).toBe("hello componentinner loading");
    expect(componentRuns).toHaveBeenCalledTimes(1);
    expect(componentDestroyed).not.toHaveBeenCalled();

    resolveNested("nested ready");
    for (let index = 0; index < 8; index++) await Promise.resolve();

    expect(target.textContent).toBe("hello componentnested ready");
    expect(componentRuns).toHaveBeenCalledTimes(1);
    expect(componentDestroyed).not.toHaveBeenCalled();

    unmount();
    expect(componentDestroyed).toHaveBeenCalledTimes(1);
    expect(target.childNodes).toHaveLength(0);
  });

  it("disposes a compiled Template/Await fallback with keyed component rows", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    type Page = { results: Array<{ name: string; url: string }> };
    const url = $state("/pokemon?page=1");
    const requests: Array<{ url: string; resolve: (page: Page) => void }> = [];
    const pokeDex = $store(() => {
      const requestedUrl = url.value;
      return new Promise<Page>(resolve => requests.push({ url: requestedUrl, resolve }));
    });

    const Template = $cmpnt((props: { title: string; children: Renderable }) => {
      const root = document.createElement("div");
      const title = document.createElement("h1");
      title.textContent = props.title;
      const content = document.createElement("main");
      root.append(title, content);
      content.append(document.createComment("$vtemplate-children"));
      $insert(content, props.children, "template-children", false);
      return root;
    });

    const Row = $cmpnt((props: { name: string; url: string; index: number }) => {
      const tr = document.createElement("tr");
      const idCell = document.createElement("td");
      const nameCell = document.createElement("td");
      const urlCell = document.createElement("td");
      idCell.append(document.createComment("$vrow-id"));
      $insert(idCell, () => props.index + 1, "row-id", false);
      nameCell.append(document.createComment("$vrow-name"));
      $insert(nameCell, () => props.name, "row-name", false);
      urlCell.append(document.createComment("$vrow-url"));
      $insert(urlCell, () => props.url, "row-url", false);
      $on(urlCell, "click", () => window.alert(props.url));
      $insert(tr, [idCell, nameCell, urlCell]);
      return tr;
    });

    const unmount = renderToDOM(() => Template({
      get title() {
        return "PokeDex List (via Await)";
      },
      get children() {
        const table = document.createElement("table");
        const tbody = document.createElement("tbody");
        table.append(tbody);
        tbody.append(document.createComment("$vawait-slot"));
        $insert(tbody, () => Await({
          get fallback() {
            const rows = $for(
              () => Array.from({ length: 20 }, (_, index) => index + 1),
              number => {
                const tr = document.createElement("tr");
                const td = document.createElement("td");
                $attr(td, "colspan", 3);
                $attr(td, "class", "h-6 text-center");
                td.append(document.createComment("$v~skeleton-text"));
                $insert(td, () => number.value === 10 ? "loading..." : "\u00a0", "skeleton-text", false);
                $insert(tr, td);
                return tr;
              },
              number => number,
              true,
              false,
              true,
              true,
            );

            const pagination = document.createElement("tr");
            const cell = document.createElement("td");
            $attr(cell, "colspan", 3);
            const controls = document.createElement("div");
            $attr(controls, "class", "flex gap-4 justify-center");
            const previous = document.createElement("button");
            previous.textContent = "Previous";
            $attr(previous, "class", "btn");
            $attr(previous, "disabled", true);
            const next = document.createElement("button");
            next.textContent = "Next";
            $attr(next, "class", "btn");
            $attr(next, "disabled", true);
            $insert(controls, previous);
            $insert(controls, next);
            $insert(cell, controls);
            $insert(pagination, cell);

            return [rows, pagination];
          },
          get children() {
            return $for(
            () => pokeDex.results,
            (pokemon, index) => Row({
              get name() { return pokemon.value.name; },
              get url() { return pokemon.value.url; },
              get index() { return index.value; },
            }),
            pokemon => pokemon.name,
            true,
            true,
            true,
            true,
          );
          },
        }), "await-slot", true);
        return table;
      },
    }), target);

    expect(requests.map(request => request.url)).toEqual(["/pokemon?page=1"]);
    expect(target.textContent).toContain("loading...");
    expect(target.querySelectorAll("tr")).toHaveLength(21);

    requests[0]!.resolve({
      results: [
        { name: "bulbasaur", url: "/pokemon/1" },
        { name: "ivysaur", url: "/pokemon/2" },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("PokeDex List (via Await)1bulbasaur/pokemon/12ivysaur/pokemon/2");
    expect(target.querySelectorAll("tr")).toHaveLength(2);

    unmount();
    expect(target.childNodes).toHaveLength(0);
  });

  it("disposes an async conditional branch cleanly when its resource settles", async () => {
    const target = document.createElement("div");
    document.body.append(target);

    let finish!: (value: string) => void;
    const resource = $state(() => new Promise<string>(resolveValue => {
      finish = resolveValue;
    }));
    const destroyed = vi.fn();

    function Loading() {
      onDestroy(destroyed);
      return document.createTextNode("loading");
    }

    const unmount = renderToDOM(() =>
      $if(() => isPending(resource), () => Loading(), () => resource.value),
    target);

    expect(target.textContent).toBe("loading");
    finish("ready");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("ready");
    expect(destroyed).toHaveBeenCalledOnce();
    unmount();
  });

});
