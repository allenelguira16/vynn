// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { getOwner, onDestroy } from "@vynn-new/reactivity";
import { mount } from "../src/mount.js";
import { appendValue } from "../src/dom/nodes.js";
import { createContext } from "../src/context.js";

describe("VRE2 createContext", () => {
  it("provides values to nested descendants and restores the outer provider", () => {
    const [Provider, useContext] = createContext<string>();
    const container = document.createElement("div");

    const root = mount(() => Provider({
      value: "outer",
      get children() {
        const fragment = document.createDocumentFragment();
        fragment.appendChild(document.createTextNode(useContext()));
        appendValue(fragment, Provider({
          value: "inner",
          get children() {
            return document.createTextNode(useContext());
          }
        }));
        fragment.appendChild(document.createTextNode(useContext()));
        return fragment;
      }
    }), container);

    expect(container.textContent).toBe("outerinnerouter");
    root.dispose();
    expect(container.textContent).toBe("");
  });

  it("isolates sibling providers", () => {
    const [Provider, useContext] = createContext<string>();
    const container = document.createElement("div");
    const root = mount(() => [
      Provider({ value: "first", get children() { return document.createTextNode(useContext()); } }),
      Provider({ value: "second", get children() { return document.createTextNode(useContext()); } })
    ], container);

    expect(container.textContent).toBe("firstsecond");
    root.dispose();
  });

  it("uses a non-identity Owner scope instead of an async resource", () => {
    const [Provider, useContext] = createContext<string>();
    const container = document.createElement("div");
    let parentIdentity: string | undefined;
    let providerKind: string | undefined;
    let providerIdentity: string | undefined;

    const root = mount(() => {
      parentIdentity = getOwner()?.identityID;
      return Provider({
        value: "scoped",
        get children() {
          providerKind = getOwner()?.kind;
          providerIdentity = getOwner()?.identityID;
          return document.createTextNode(useContext());
        }
      });
    }, container);

    expect(providerKind).toBe("owner");
    expect(providerIdentity).toBe(parentIdentity);
    expect(container.textContent).toBe("scoped");
    root.dispose();
  });

  it("disposes child-owned cleanups with the Provider Owner", () => {
    const [Provider] = createContext<string>();
    const container = document.createElement("div");
    const cleanup = vi.fn();
    const root = mount(() => Provider({
      value: "value",
      get children() {
        onDestroy(cleanup);
        return document.createTextNode("child");
      }
    }), container);

    expect(cleanup).not.toHaveBeenCalled();
    root.dispose();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("throws when a context is read without a matching Provider", () => {
    const [, useContext] = createContext<string>();
    const container = document.createElement("div");

    expect(() => mount(() => {
      useContext();
      return null;
    }, container)).toThrow("Context used without wrapping it in its Provider");
  });
});
