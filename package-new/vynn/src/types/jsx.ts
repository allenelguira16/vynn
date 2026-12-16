import type { Renderable } from "@vynn/render";
import type { JSXIntrinsicElements } from "./intrinsic-elements";
import type { NullableProps } from "./common-attributes";

export namespace JSX {
  export type Element = Renderable;

  export type IntrinsicElements = {
    [Tag in keyof JSXIntrinsicElements]: NullableProps<
      JSXIntrinsicElements[Tag] & Attributes
    >;
  };

  export interface ElementChildrenAttribute {
    children: object;
  }

  export interface ElementAttributesProperty {
    props: object;
  }

  export interface Attributes {
    key?: string | number;
  }

  export interface IntrinsicAttributes {
    key?: string | number;
  }
}
