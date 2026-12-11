import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { readRenderSlotAccessor } from "../../src/render/render-slot";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("components/provider-context.ts", () => {
  it("provides a value to deferred children in a dedicated Owner", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    let childOwner: ReturnType<typeof createOwner> | undefined;

    const children = runWithOwner(parent, () => Provider({
      value: "vynn",
      get children() {
        childOwner = createOwner();
        return runWithOwner(childOwner, useContext);
      },
    }));

    expect(readRenderSlotAccessor(children as () => string)).toBe("vynn");
    expect(() => runWithOwner(parent, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(parent);
  });

  it("keeps the nearest nested provider value", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);

    const children = runWithOwner(parent, () => Provider({
      value: "outer",
      get children() {
        return Provider({
          value: "inner",
          get children() {
            const child = createOwner();
            return runWithOwner(child, useContext);
          },
        });
      },
    }));

    const nestedChildren = readRenderSlotAccessor(children as () => () => string);
    expect(readRenderSlotAccessor(nestedChildren)).toBe("inner");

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
