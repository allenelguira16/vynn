import { describe, expect, it, vi } from "vitest";
import * as reactivity from "@vynn/reactivity";
import * as vynn from "../src";
import { withRenderHost, type RenderHost, type RenderNode } from "@vynn/render/internal";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "@vynn/reactivity";
import {
  reportOwnerError,
  registerResourceCodec as registerInternalResourceCodec,
  serializeResourceSnapshotValue,
  deserializeResourceSnapshotValue,
} from "@vynn/reactivity/internal";

type TestBoundary = {
  fallback: readonly RenderNode[];
  children: () => RenderNode[];
  promises: readonly Promise<unknown>[];
  fallbackOwner?: import("@vynn/reactivity").Owner;
  owner: import("@vynn/reactivity").Owner | null;
  suspense?: boolean;
  renderErrorFallback?: (error: unknown) => readonly RenderNode[] | undefined;
};

function createTestHost(platform: "client" | "server" = "client") {
  const sentinel = { kind: "async-boundary" } as unknown as RenderNode;
  const modules: string[] = [];
  let boundary: TestBoundary | undefined;
  let onBoundary: ((value: TestBoundary) => void) | undefined;

  const host = {
    platform,
    nodes: {
      isNode(value: unknown): value is RenderNode {
        return typeof value === "object" && value !== null && "kind" in value;
      },
      kind(node: RenderNode) {
        return (node as { kind?: string }).kind ?? "other";
      },
      createComment(value: string) {
        return { kind: "comment", value } as unknown as RenderNode;
      },
      commentData(node: RenderNode) {
        const value = node as { kind?: string; value?: string };
        return value.kind === "comment" ? value.value ?? "" : null;
      },
      text(node: RenderNode) {
        const value = node as { value?: string };
        return value.value ?? "";
      },
      createText(value: string) {
        return { kind: "text", value } as unknown as RenderNode;
      },
    },
    resolveChildren(callback: () => unknown): RenderNode[] {
      const result: RenderNode[] = [];
      const visit = (value: unknown): void => {
        if (value === null || value === undefined || typeof value === "boolean") return;
        if (typeof value === "function") {
          visit((value as () => unknown)());
          return;
        }
        if (Array.isArray(value)) {
          for (const child of value) visit(child);
          return;
        }
        result.push(value as RenderNode);
      };
      visit(callback());
      return result;
    },
    server: {
      registerModule(moduleId: string) { modules.push(moduleId); },
    },
    async: {
      createBoundary(
        fallback: readonly RenderNode[],
        children: () => RenderNode[],
        promises: readonly Promise<unknown>[],
        fallbackOwner?: import("@vynn/reactivity").Owner,
        suspense?: boolean,
        renderErrorFallback?: (error: unknown) => readonly RenderNode[] | undefined,
      ): RenderNode {
        boundary = {
          fallback,
          children,
          promises,
          fallbackOwner,
          owner: getOwner(),
          suspense,
          renderErrorFallback,
        };
        onBoundary?.(boundary);
        return sentinel;
      },
    },
  } as unknown as RenderHost;

  return {
    host,
    sentinel,
    modules,
    get boundary() { return boundary; },
    set onBoundary(callback: (value: TestBoundary) => void) { onBoundary = callback; },
  };
}

describe("vynn public package surface", () => {
  it("re-exports the consumer-facing reactivity API from the singleton package", () => {
    expect(vynn.$state).toBe(reactivity.$state);
    expect(vynn.$store).toBe(reactivity.$store);
    expect(vynn.$computed).toBe(reactivity.$computed);
    expect(vynn.$effect).toBe(reactivity.$effect);
    expect(vynn.onMount).toBe(reactivity.onMount);
    expect(vynn.onDestroy).toBe(reactivity.onDestroy);
    expect(vynn.isPending).toBe(reactivity.isPending);
    expect(vynn.resolve).toBe(reactivity.resolve);
  });

  it("exposes server-function codecs, errors, and invocation from the consumer API", () => {
    expect(vynn.registerServerFunctionCodec).toBe(reactivity.registerServerFunctionCodec);
    expect(vynn.ServerFunctionError).toBe(reactivity.ServerFunctionError);
    expect(vynn.invokeServerFunction).toBeTypeOf("function");
  });

  it("keeps state, computed values, and effects reactive through the package entry", async () => {
    const count = vynn.$state(1);
    const doubled = vynn.$computed(() => count.value * 2);
    const observed = vi.fn();

    const dispose = vynn.$effect(() => {
      observed(doubled.value);
    });

    expect(doubled.value).toBe(2);
    expect(observed).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(observed).toHaveBeenLastCalledWith(2);

    count.value = 2;

    expect(doubled.value).toBe(4);
    await Promise.resolve();
    expect(observed).toHaveBeenLastCalledWith(4);

    dispose();
  });

  it("scopes context values to Provider children and restores the outer Provider", () => {
    const [ThemeProvider, useTheme] = vynn.createContext<string>();
    const owner = createOwner(null);
    const values: string[] = [];

    runWithOwner(owner, () => {
      const outer = ThemeProvider({
        value: "dark",
        children: () => {
          values.push(useTheme());

          const inner = ThemeProvider({
            value: "light",
            children: () => {
              values.push(useTheme());
              return null;
            },
          });
          if (typeof inner === "function") inner();

          values.push(useTheme());
          return null;
        },
      });

      expect(() => useTheme()).toThrow(
        "Context used without wrapping it in its Provider",
      );
      if (typeof outer === "function") outer();
    });

    expect(values).toEqual(["dark", "light", "dark"]);
    disposeOwner(owner);
  });

  it("evaluates lazy Provider children inside the provider Owner", () => {
    const [ThemeProvider, useTheme] = vynn.createContext<string>();
    const owner = createOwner(null);
    let childEvaluations = 0;
    let content: unknown;

    runWithOwner(owner, () => {
      const provider = ThemeProvider({
        value: "dark",
        get children() {
          childEvaluations++;
          return useTheme();
        },
      });

      expect(childEvaluations).toBe(0);
      content = typeof provider === "function" ? provider() : provider;
      expect(() => useTheme()).toThrow();
    });

    expect(childEvaluations).toBe(1);
    expect(content).toBe("dark");
    disposeOwner(owner);
  });

  it("makes context values available to descendant Owners", () => {
    const [ThemeProvider, useTheme] = vynn.createContext<string>();
    const parent = createOwner(null);
    let descendant = parent;
    let provider: ReturnType<typeof ThemeProvider> | undefined;

    runWithOwner(parent, () => {
      provider = ThemeProvider({
        value: "shared",
        children: () => {
          descendant = createOwner();
          return null;
        },
      });
    });

    if (typeof provider === "function") provider();
    expect(runWithOwner(descendant, useTheme)).toBe("shared");
    disposeOwner(parent);
  });

  it("passes reactive context values through without unwrapping them", () => {
    const name = vynn.$state("test");
    const [NameProvider, useNameContext] = vynn.createContext<typeof name>();
    const owner = createOwner(null);
    let provided: typeof name | undefined;

    runWithOwner(owner, () => {
      const result = NameProvider({
        value: name,
        children: () => useNameContext(),
      });
      provided = typeof result === "function" ? result() : undefined;
    });

    expect(provided).toBe(name);
    name.value = "updated";
    expect(provided?.value).toBe("updated");
    disposeOwner(owner);
  });

  it("throws when a context hook is called without its Provider", () => {
    const [, useLocale] = vynn.createContext<string>();
    const owner = createOwner(null);

    expect(() => runWithOwner(owner, useLocale)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(owner);
  });

  it("renders Await children directly when there are no pending resources", () => {
    const owner = createOwner(null);
    const host = createTestHost();
    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({ children: () => "Ready" }),
    );

    expect(result).toEqual(["Ready"]);
    disposeOwner(owner);
  });

  it("keeps a live boundary for re-suspension when suspense is enabled", () => {
    const owner = createOwner(null);
    const host = createTestHost();
    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({
        fallback: "Loading",
        suspense: true,
        children: () => "Initially ready",
      }),
    );

    expect(result).toBe(host.sentinel);
    expect(host.boundary?.suspense).toBe(true);
    expect(host.boundary?.promises).toEqual([]);
    expect(host.boundary?.children()).toEqual(["Initially ready"]);
    disposeOwner(owner);
  });

  it("collects pending resources and preserves the fallback until the child is ready", async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => {
      finish = resolve;
    });
    const owner = createOwner(null);
    const host = createTestHost();
    const resource = vynn.$state(() => pending);
    let boundary: ReturnType<typeof createTestHost>["boundary"] | undefined;

    host.onBoundary = value => { boundary = value; };
    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({
        fallback: "Loading",
        children: () => resource.value,
      }),
    );

    expect(result).toBe(host.sentinel);
    expect(boundary?.fallback).toEqual(["Loading"]);
    expect(boundary?.promises).toContain(pending);
    expect(boundary?.fallbackOwner?.parent).toBe(boundary?.owner);
    expect(boundary?.owner?.parent).toBe(owner);

    finish("Loaded");
    await Promise.resolve();
    await Promise.resolve();

    expect(boundary?.children()).toEqual(["Loaded"]);
    disposeOwner(owner);
  });

  it("passes the nearest Catch fallback to a pending Await boundary", () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => {
      finish = resolve;
    });
    const owner = createOwner(null);
    const host = createTestHost();
    const resource = vynn.$state(() => pending);

    const boundary = withRenderHost(owner, host.host, () =>
      vynn.Catch({
        children: () => vynn.Await({
          fallback: "Loading",
          children: () => resource.value,
        }),
        fallback: error => "Caught streamed error: " + error.message,
      }),
    );

    expect(boundary).toBeTypeOf("function");
    expect(host.boundary?.renderErrorFallback).toBeTypeOf("function");

    const fallback = host.boundary!.renderErrorFallback!(new Error("resource rejected"));
    expect(fallback).toEqual(["Caught streamed error: resource rejected"]);
    expect(host.host.resolveChildren(() => boundary)).toEqual([
      "Caught streamed error: resource rejected",
    ]);

    finish("unused");
    disposeOwner(owner);
  });

  it("lets Await handle pending reads inside a Catch subtree", () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => {
      finish = resolve;
    });
    const owner = createOwner(null);
    const host = createTestHost();
    const resource = vynn.$state(() => pending);

    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({
        fallback: "Loading outer boundary",
        children: () => vynn.Catch({
          children: () => resource.value,
          fallback: error => "Error: " + error.message,
        }),
      }),
    );

    expect(result).toBe(host.sentinel);
    expect(host.boundary?.fallback).toEqual(["Loading outer boundary"]);
    expect(host.boundary?.promises).toContain(pending);

    finish("Ready");
    disposeOwner(owner);
  });

  it("renders the Catch fallback after an error from its child Owner", () => {
    const owner = createOwner(null);
    const host = createTestHost();
    let childOwner: ReturnType<typeof createOwner> | null = null;

    const boundary = withRenderHost(owner, host.host, () =>
      vynn.Catch({
        children: () => {
          childOwner = getOwner();
          return "Child";
        },
        fallback: error => "Caught: " + (error as Error).message,
      }),
    );

    expect(host.host.resolveChildren(() => boundary)).toEqual(["Child"]);
    expect(childOwner).not.toBeNull();

    reportOwnerError(childOwner, new Error("render failed"));

    expect(host.host.resolveChildren(() => boundary)).toEqual(["Caught: render failed"]);
    disposeOwner(owner);
  });

  it("catches synchronous child failures and leaves fallback failures to outer boundaries", () => {
    const owner = createOwner(null);
    const host = createTestHost();

    const boundary = withRenderHost(owner, host.host, () =>
      vynn.Catch({
        children: () => {
          throw new Error("initial failure");
        },
        fallback: error => "Recovered: " + (error as Error).message,
      }),
    );

    expect(host.host.resolveChildren(() => boundary)).toEqual(["Recovered: initial failure"]);

    const failingFallback = withRenderHost(owner, host.host, () =>
      vynn.Catch({
        children: () => {
          throw new Error("child failure");
        },
        fallback: () => {
          throw new Error("fallback failure");
        },
      }),
    );

    expect(() => host.host.resolveChildren(() => failingFallback)).toThrow("fallback failure");
    disposeOwner(owner);
  });

  it("loads and shares a lazy default export through Await", async () => {
    let finish!: (module: { default: (props: { name: string }) => string }) => void;
    const modulePromise = new Promise<{ default: (props: { name: string }) => string }>(resolve => {
      finish = resolve;
    });
    const loader = vi.fn(() => modulePromise);
    const Lazy = vynn.lazy(loader);
    const owner = createOwner(null);
    const host = createTestHost();

    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({
        fallback: "Loading component",
        children: () => [Lazy({ name: "first" }), Lazy({ name: "second" })],
      }),
    );

    expect(result).toBe(host.sentinel);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(host.boundary?.fallback).toEqual(["Loading component"]);

    finish({
      default: ({ name }) => "Hello " + name,
    });
    await host.boundary!.promises[0];

    expect(host.boundary?.children()).toEqual(["Hello first", "Hello second"]);
    expect(loader).toHaveBeenCalledTimes(1);
    disposeOwner(owner);
  });

  it("supports named lazy exports and registers unique SSR ranges for repeated instances", async () => {
    const owner = createOwner(null);
    const host = createTestHost("server");
    const Lazy = vynn.lazy(
      async () => ({
        Screen: () => "Named screen",
      }),
      "Screen",
      "routes/screen.tsx",
    );

    const result = withRenderHost(owner, host.host, () =>
      vynn.Await({
        fallback: "Loading",
        children: () => [Lazy(), Lazy()],
      }),
    );

    expect(result).toBe(host.sentinel);
    expect(host.modules).toContain("routes/screen.tsx");
    await host.boundary!.promises[0];

    const rendered = host.boundary!.children();
    const markers = rendered
      .map(node => host.host.nodes.commentData?.(node))
      .filter((value): value is string => value !== null && value !== undefined);
    expect(markers).toHaveLength(4);
    expect(markers[0]).toMatch(/^vynn:lazy:start:/);
    expect(markers[1]).toMatch(/^vynn:lazy:end:/);
    expect(markers[2]).toMatch(/^vynn:lazy:start:/);
    expect(markers[3]).toMatch(/^vynn:lazy:end:/);
    expect(markers[0]).not.toBe(markers[2]);
    expect(rendered.filter(node => host.host.nodes.kind(node) !== "comment"))
      .toEqual(["Named screen", "Named screen"]);

    disposeOwner(owner);
  });

  it("lets a Catch fallback reset and recreate its child Owner", () => {
    const owner = createOwner(null);
    const host = createTestHost();
    let attempts = 0;
    let retry: (() => void) | undefined;

    const boundary = withRenderHost(owner, host.host, () =>
      vynn.Catch({
        children: () => {
          attempts++;
          if (attempts === 1) throw new Error("first attempt failed");
          return "Recovered child";
        },
        fallback: (_error, reset) => {
          retry = reset;
          return "Fallback";
        },
      }),
    );

    expect(host.host.resolveChildren(() => boundary)).toEqual(["Fallback"]);
    expect(attempts).toBe(1);

    retry!();

    expect(host.host.resolveChildren(() => boundary)).toEqual(["Recovered child"]);
    expect(attempts).toBe(2);
    disposeOwner(owner);
  });


  it("exposes shared resource codecs through the vynn consumer API", () => {
    class UserID {
      constructor(readonly value: string) {}
    }

    expect(vynn.registerResourceCodec).toBe(registerInternalResourceCodec);

    const unregister = vynn.registerResourceCodec<UserID>({
      tag: "public-user-id",
      test: (value): value is UserID => value instanceof UserID,
      serialize: value => value.value,
      deserialize: value => new UserID(String(value)),
    });

    try {
      const encoded = serializeResourceSnapshotValue({ primary: new UserID("user-42") });
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) throw new Error("Expected custom resource value to serialize.");
      const restored = deserializeResourceSnapshotValue(
        JSON.parse(JSON.stringify(encoded.value)),
      ) as { primary: UserID };
      expect(restored.primary).toBeInstanceOf(UserID);
      expect(restored.primary.value).toBe("user-42");
    } finally {
      unregister();
    }
  });

  it("exposes batch and transaction without wrapping the reactive runtime", () => {
    expect(vynn.batch).toBe(reactivity.batch);
    expect(vynn.transaction).toBe(reactivity.transaction);
    expect(vynn.untrack).toBe(reactivity.untrack);
  });
});
