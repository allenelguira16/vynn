import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { readRenderSlotAccessor } from "../../src/render/render-slot";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("components/provider-context.ts", () => {
  it("provides a value to the current owner", () => {
    const [Provider, useContext] = createContext<string>();
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      Provider({ value: "vynn", children: null });
      expect(useContext()).toBe("vynn");
    });

    disposeOwner(owner);
  });

  it("reads a provider value from an ancestor owner", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());

    runWithOwner(parent, () => {
      Provider({ value: "shared", children: null });
    });

    expect(runWithOwner(child, useContext)).toBe("shared");

    disposeOwner(parent);
  });

  it("evaluates lazy child getters within the Provider's captured Owner", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    const unrelated = createOwner(null);
    let getterUsedProviderOwner = false;

    const children = runWithOwner(parent, () => Provider({
      value: "shared",
      get children() {
        getterUsedProviderOwner = getOwner() === parent;
        return useContext();
      },
    }));

    expect(
      runWithOwner(unrelated, () =>
        readRenderSlotAccessor(children as () => string),
      ),
    ).toBe("shared");
    expect(getterUsedProviderOwner).toBe(true);

    disposeOwner(parent);
    disposeOwner(unrelated);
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
