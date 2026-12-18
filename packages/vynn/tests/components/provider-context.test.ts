import { describe, expect, it } from "vitest";

// @vitest-environment jsdom

import { $cmpnt, resolveNode, type JSX } from "@vynn/render";

import { createContext } from "../../src/components/provider-context";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity";

describe("components/provider-context.ts", () => {
  it("provides values only inside each provider scope", () => {
    const [Provider, useContext] = createContext<string>();
    const owner = createOwner(null);
    const values: string[] = [];

    runWithOwner(owner, () => {
      Provider({
        value: "first",
        get children() {
          values.push(useContext());
          return null;
        },
      });
      Provider({
        value: "second",
        get children() {
          values.push(useContext());
          return null;
        },
      });

      expect(() => useContext()).toThrow(
        "Context used without wrapping it in its Provider",
      );
    });

    expect(values).toEqual(["first", "second"]);
    disposeOwner(owner);
  });

  it("re-enters the Provider Owner when lazy children are evaluated", () => {
    const [Provider, useContext] = createContext<string>();
    const owner = createOwner(null);
    let childReads = 0;

    const children = runWithOwner(owner, () =>
      Provider({
        value: "deferred",
        get children() {
          return () => {
            childReads++;
            return useContext();
          };
        },
      }),
    );

    expect(typeof children).toBe("function");
    expect(childReads).toBe(0);

    if (typeof children !== "function") {
      throw new Error("Expected Provider to preserve its lazy child accessor");
    }

    // The Provider call has already returned, so this verifies that the
    // accessor restores the Provider Owner rather than relying on the caller.
    expect(children()).toBe("deferred");
    expect(childReads).toBe(1);

    expect(() => runWithOwner(owner, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(owner);
  });

  it("restores the outer provider after a nested provider returns", () => {
    const [Provider, useContext] = createContext<string>();
    const owner = createOwner(null);
    const values: string[] = [];

    runWithOwner(owner, () => {
      Provider({
        value: "outer",
        get children() {
          values.push(useContext());
          Provider({
            value: "inner",
            get children() {
              values.push(useContext());
              return null;
            },
          });
          values.push(useContext());
          return null;
        },
      });
    });

    expect(values).toEqual(["outer", "inner", "outer"]);
    disposeOwner(owner);
  });

  it("makes provider values available to descendant owners", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    let descendant = parent;

    runWithOwner(parent, () => {
      Provider({
        value: "shared",
        get children() {
          descendant = createOwner();
          return null;
        },
      });
    });

    expect(runWithOwner(descendant, useContext)).toBe("shared");
    disposeOwner(parent);
  });

  it("throws when there is no matching provider", () => {
    const [, useContext] = createContext<string>();
    const owner = createOwner(null);

    expect(() => runWithOwner(owner, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(owner);
  });

  it("preserves Provider context through nested component child accessors", () => {
    const [Provider, useContext] = createContext<string>();
    const Input = $cmpnt(() => useContext());
    const Wrapper = $cmpnt((props: { children: JSX.Element }) => [
      document.createTextNode(" "),
      () => props.children,
    ]);
    const Form = $cmpnt((props: { value: string; children: JSX.Element }) =>
      Provider({
        get value() {
          return props.value;
        },
        get children() {
          return () => props.children;
        },
      }),
    );
    const Template = $cmpnt((props: { children: JSX.Element }) => [
      () => props.children,
    ]);
    const Contexts = $cmpnt(() =>
      Template({
        get children() {
          return [
            Form({
              get value() {
                return "first";
              },
              get children() {
                return Input({});
              },
            }),
            Form({
              get value() {
                return "second";
              },
              get children() {
                return Wrapper({
                  get children() {
                    return Input({});
                  },
                });
              },
            }),
          ];
        },
      }),
    );

    const owner = createOwner(null);
    const container = document.createElement("div");

    try {
      const nodes = runWithOwner(owner, () => resolveNode(() => Contexts()));
      container.append(...nodes);

      expect(container.textContent).toBe("first second");
    } finally {
      disposeOwner(owner);
    }
  });

});
