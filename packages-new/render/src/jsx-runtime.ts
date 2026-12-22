import type { RenderValue } from "./dom/nodes.js";

/** JSX types for the VRE2 compiler and TypeScript's automatic JSX runtime. */
export namespace JSX {
  export type Element = RenderValue;

  export interface ElementChildrenAttribute {
    children: unknown;
  }

  export interface IntrinsicAttributes {
    key?: string | number | symbol;
  }

  export interface IntrinsicElements {
    [element: string]: Record<string, unknown> & {
      children?: RenderValue;
    };
  }
}
