/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { Portal } from "../src/components/portal";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../src/life-cycle/owner";
import { $cmpnt, disposeNodeOwner, hasNodeOwner, registerNodeOwner } from "../src/render/component";
import { REF, WRITABLE_REF, isRef, isWritableRef, markRef } from "../src/reactivity/ref";

afterEach(() => vi.unstubAllEnvs());

describe("runtime reference and component ownership edges", () => {
  it("brands refs without exposing the internal symbols as enumerable keys", () => {
    const readonly = markRef({ value: "readonly" }, false);
    const writable = markRef({ value: "writable" }, true);
    const callable = markRef(Object.assign(() => 1, {}), true);

    expect(isRef(readonly)).toBe(true);
    expect(isWritableRef(readonly)).toBe(false);
    expect(isRef(writable)).toBe(true);
    expect(isWritableRef(writable)).toBe(true);
    expect(isRef(callable)).toBe(true);
    expect(isWritableRef(callable)).toBe(true);
    expect(Object.keys(writable)).toEqual(["value"]);
    expect(Object.getOwnPropertyDescriptor(writable, REF)).toMatchObject({
      value: true,
      enumerable: false,
      writable: false,
      configurable: false
    });
    expect(Object.getOwnPropertyDescriptor(writable, WRITABLE_REF)?.enumerable).toBe(false);
  });

  it("rejects nullish and primitive ref candidates but accepts symbol-marked functions", () => {
    for (const value of [null, undefined, 0, 1, "ref", true, Symbol("ref")]) {
      expect(isRef(value)).toBe(false);
      expect(isWritableRef(value)).toBe(false);
    }

    const fn = () => undefined;
    Object.defineProperty(fn, REF, { value: true });
    Object.defineProperty(fn, WRITABLE_REF, { value: true });
    expect(isRef(fn)).toBe(true);
    expect(isWritableRef(fn)).toBe(true);
  });

  it("returns a plain component value and disposes its temporary owner immediately", () => {
    vi.stubEnv("SSR", false);
    const element = document.createElement("main");
    let observedOwner: ReturnType<typeof getOwner> = null;

    const Component = $cmpnt(() => {
      observedOwner = getOwner();
      return element;
    });

    expect(Component()).toBe(element);
    expect(observedOwner).not.toBeNull();
    expect(getOwner()).toBeNull();
  });

  it("binds nested accessors to the component owner and disposes its node owner", () => {
    vi.stubEnv("SSR", false);
    const destroyed = vi.fn();
    let componentOwner: ReturnType<typeof getOwner> = null;
    let firstAccessorOwner: ReturnType<typeof getOwner> = null;
    let nestedAccessorOwner: ReturnType<typeof getOwner> = null;

    const Component = $cmpnt(() => {
      componentOwner = getOwner();
      onDestroy(destroyed);

      return [
        document.createElement("span"),
        [
          () => {
            firstAccessorOwner = getOwner();
            return () => {
              nestedAccessorOwner = getOwner();
              return document.createTextNode("nested");
            };
          }
        ]
      ] as never;
    });

    const [componentValue, marker] = Component() as unknown as [
      [Node, [() => () => Node]],
      Comment
    ];
    expect(Array.isArray(componentValue)).toBe(true);
    expect(hasNodeOwner(marker)).toBe(true);

    const nested = componentValue[1][0];
    const nestedAccessor = nested();
    expect(firstAccessorOwner).toBe(componentOwner);
    expect(nestedAccessor()).toBeInstanceOf(Text);
    expect(nestedAccessorOwner).toBe(componentOwner);

    disposeNodeOwner(marker);
    disposeNodeOwner(marker);
    expect(hasNodeOwner(marker)).toBe(false);
    expect(destroyed).toHaveBeenCalledTimes(1);
  });

  it("replaces a node owner safely without allowing an older cleanup to delete it", () => {
    const node = document.createTextNode("");
    const first = createOwner(null);
    const second = createOwner(null);

    registerNodeOwner(node, first);
    registerNodeOwner(node, first);
    expect(first.cleanups).toHaveLength(1);

    registerNodeOwner(node, second);
    expect(hasNodeOwner(node)).toBe(true);

    disposeOwner(first);
    expect(hasNodeOwner(node)).toBe(true);

    disposeNodeOwner(node);
    expect(hasNodeOwner(node)).toBe(false);
    expect(second.disposed).toBe(true);
  });

  it("cleans up a failed client component before rethrowing", () => {
    vi.stubEnv("SSR", false);
    const destroyed = vi.fn();
    const Component = $cmpnt(() => {
      onDestroy(destroyed);
      throw new Error("component render failed");
    });

    expect(() => Component()).toThrow("component render failed");
    expect(destroyed).toHaveBeenCalledTimes(1);
  });

  it("cleans up a failed server component before rethrowing", () => {
    vi.stubEnv("SSR", true);
    const destroyed = vi.fn();
    const Component = $cmpnt(() => {
      onDestroy(destroyed);
      throw new Error("server component failed");
    });

    expect(() => Component()).toThrow("server component failed");
    expect(destroyed).toHaveBeenCalledTimes(1);
  });

  it("does not mount a Portal without a target", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    const portalChildren = document.createElement("strong");

    const dispose = renderToDOM(() => {
      Portal({ mount: null as never, children: portalChildren });
      return document.createElement("section");
    }, target);

    expect(target.querySelector("section")).not.toBeNull();
    expect(portalChildren.parentNode).toBeNull();

    dispose();
    expect(target.childNodes).toHaveLength(0);
  });

  it("runs registered accessors outside the current owner only under their captured owner", () => {
    vi.stubEnv("SSR", false);
    const Component = $cmpnt(() => {
      onDestroy(() => undefined);
      return [() => getOwner()] as never;
    });

    const [componentValue, marker] = Component() as unknown as [
      [() => ReturnType<typeof getOwner>],
      Comment
    ];
    const readOwner = componentValue[0];
    const other = createOwner(null);

    const capturedOwner = readOwner();
    expect(capturedOwner).not.toBeNull();
    expect(runWithOwner(other, () => readOwner())).toBe(capturedOwner);
    disposeNodeOwner(marker);
    disposeOwner(other);
  });
});
