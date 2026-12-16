import type { JSX } from "./jsx";

export type PropsWithChildren<T = unknown> = T & {
  children?: JSX.Element;
};

export type PropsWithRef<T = unknown, ElementType extends Element = HTMLElement> = T & {
  ref?: ((element: ElementType) => void) | ElementType;
};

export type FC<T = object> = (props: T) => JSX.Element;
