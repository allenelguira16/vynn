import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { $bindContext } from "@vynn/render";
import { $computed, $renderEffect, createStateValue } from "@vynn/reactivity";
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

  it("preserves a lexical provider when a fragment accessor runs in another slot Owner", () => {
    const [Provider, useContext] = createContext<string>();
    const providerRoot = createOwner(null);
    const slotRoot = createOwner(null);
    let readContext!: () => string;

    runWithOwner(providerRoot, () => {
      Provider({
        value: "provided",
        get children() {
          readContext = $bindContext(useContext);
          return null;
        },
      });
    });

    expect(runWithOwner(slotRoot, readContext)).toBe("provided");

    disposeOwner(slotRoot);
    disposeOwner(providerRoot);
  });

  it("prefers a nearer provider over a bound outer provider", () => {
    const [Provider, useContext] = createContext<string>();
    const outerRoot = createOwner(null);
    const slotRoot = createOwner(null);
    let readContext!: () => string;

    runWithOwner(outerRoot, () => {
      Provider({
        value: "outer",
        get children() {
          readContext = $bindContext(useContext);
          return null;
        },
      });
    });

    runWithOwner(slotRoot, () => {
      Provider({
        value: "inner",
        get children() {
          expect(readContext()).toBe("inner");
          return null;
        },
      });
    });

    expect(runWithOwner(slotRoot, readContext)).toBe("outer");

    disposeOwner(slotRoot);
    disposeOwner(outerRoot);
  });

  it("preserves Provider context for a computed created inside a bound accessor", () => {
    const [Provider, useContext] = createContext<string>();
    const providerRoot = createOwner(null);
    const slotRoot = createOwner(null);
    const revision = createStateValue("first");
    let createComputed!: () => void;
    let computed!: { value: string };

    runWithOwner(providerRoot, () => {
      Provider({
        value: "provided",
        get children() {
          createComputed = $bindContext(() => {
            computed = $computed(() => `${useContext()}: ${revision.value}`);
          });
          return null;
        },
      });
    });

    runWithOwner(slotRoot, createComputed);
    expect(computed.value).toBe("provided: first");

    revision.value = "second";
    expect(computed.value).toBe("provided: second");

    disposeOwner(slotRoot);
    disposeOwner(providerRoot);
  });

  it("preserves Provider context for an effect created inside a bound accessor", () => {
    const [Provider, useContext] = createContext<string>();
    const providerRoot = createOwner(null);
    const slotRoot = createOwner(null);
    const revision = createStateValue("first");
    const observed: string[] = [];
    let createEffect!: () => void;

    runWithOwner(providerRoot, () => {
      Provider({
        value: "provided",
        get children() {
          createEffect = $bindContext(() => {
            $renderEffect(() => {
              observed.push(`${useContext()}: ${revision.value}`);
            });
          });
          return null;
        },
      });
    });

    runWithOwner(slotRoot, createEffect);
    expect(observed).toEqual(["provided: first"]);

    revision.value = "second";
    expect(observed).toEqual(["provided: first", "provided: second"]);

    disposeOwner(slotRoot);
    disposeOwner(providerRoot);
  });

  it("preserves the captured provider when a bound accessor creates another bound accessor", () => {
    const [Provider, useContext] = createContext<string>();
    const providerRoot = createOwner(null);
    const slotRoot = createOwner(null);
    const unrelatedRoot = createOwner(null);
    let createNestedAccessor!: () => () => string;

    runWithOwner(providerRoot, () => {
      Provider({
        value: "outer",
        get children() {
          createNestedAccessor = $bindContext(() => $bindContext(useContext));
          return null;
        },
      });
    });

    const nestedAccessor = runWithOwner(slotRoot, createNestedAccessor);
    expect(runWithOwner(unrelatedRoot, nestedAccessor)).toBe("outer");

    disposeOwner(unrelatedRoot);
    disposeOwner(slotRoot);
    disposeOwner(providerRoot);
  });

  it("throws when there is no matching provider", () => {
    const [, useContext] = createContext<string>();
    const owner = createOwner(null);

    expect(() => runWithOwner(owner, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(owner);
  });
});
