import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";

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

  it("throws when there is no matching provider", () => {
    const [, useContext] = createContext<string>();
    const owner = createOwner(null);

    expect(() => runWithOwner(owner, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(owner);
  });
});
