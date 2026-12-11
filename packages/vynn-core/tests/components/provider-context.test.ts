// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import {
  getRenderSlotMetadata,
  readRenderSlotAccessor,
} from "../../src/render/render-slot";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";
import type { JSX } from "../../src/types/jsx";

function getProviderSlot(rendered: JSX.Element): () => JSX.Element {
  if (!Array.isArray(rendered)) {
    throw new Error("Expected the Provider component to return its render slot.");
  }

  const slot = rendered.find((child) => typeof child === "function");
  if (typeof slot !== "function") {
    throw new Error("Expected the Provider render slot to be present.");
  }

  return slot as () => JSX.Element;
}
function getProviderOwner(slot: () => JSX.Element) {
  const owner = getRenderSlotMetadata(slot)?.owner;
  if (!owner) throw new Error("Expected the Provider render slot to capture its Owner.");
  return owner;
}

describe("components/provider-context.ts", () => {
  it("provides a value inside its own component Owner, not the caller Owner", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    let rendered!: JSX.Element;

    runWithOwner(parent, () => {
      rendered = Provider({ value: "vynn", children: null });
    });

    const slot = getProviderSlot(rendered);
    const providerOwner = getRenderSlotMetadata(slot)?.owner;

    expect(providerOwner).toBeDefined();
    expect(providerOwner).not.toBe(parent);
    expect(providerOwner?.parent).toBe(parent);
    expect(runWithOwner(providerOwner!, useContext)).toBe("vynn");
    expect(() => runWithOwner(parent, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(parent);
  });

  it("makes context available to descendants without leaking to siblings", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    let rendered!: JSX.Element;

    runWithOwner(parent, () => {
      rendered = Provider({ value: "shared", children: null });
    });

    const slot = getProviderSlot(rendered);
    const providerOwner = getProviderOwner(slot);
    const child = runWithOwner(providerOwner, () => createOwner());
    const sibling = runWithOwner(parent, () => createOwner());

    expect(runWithOwner(child, useContext)).toBe("shared");
    expect(() => runWithOwner(sibling, useContext)).toThrow(
      "Context used without wrapping it in its Provider",
    );

    disposeOwner(parent);
  });

  it("evaluates lazy child getters within the Provider's captured Owner", () => {
    const [Provider, useContext] = createContext<string>();
    const parent = createOwner(null);
    const unrelated = createOwner(null);
    let getterUsedProviderOwner = false;
    let getterRuns = 0;

    const rendered = runWithOwner(parent, () => Provider({
      value: "shared",
      get children() {
        getterRuns++;
        getterUsedProviderOwner = getOwner()?.parent === parent;
        return () => useContext();
      },
    }));

    const slot = getProviderSlot(rendered);
    const providerOwner = getRenderSlotMetadata(slot)?.owner!;
    const readChildren = () => readRenderSlotAccessor(slot);
    const child = runWithOwner(unrelated, readChildren);
    const retriedChild = runWithOwner(unrelated, readChildren);

    expect(retriedChild).toBe(child);
    expect(runWithOwner(providerOwner, child as () => string)).toBe("shared");
    expect(getterRuns).toBe(1);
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
