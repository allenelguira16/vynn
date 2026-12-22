export type SSRPrimitive = string | number | bigint | boolean | null | undefined;

export interface SSRText {
  readonly kind: "text";
  readonly value: string;
}

export interface SSRFragment {
  readonly kind: "fragment";
  readonly children: readonly SSRChild[];
}

export interface SSRElement {
  readonly kind: "element";
  readonly tag: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly children?: SSRChildSource;
  readonly namespace?: "html" | "svg" | "mathml";
}

export type SSRNode = SSRText | SSRFragment | SSRElement;
/**
 * Nested server children may include async/sync chunk iterables. These are
 * consumed by the async SSR serializer; the synchronous serializer still
 * accepts only resolved node trees.
 */
export type SSRChild =
  | SSRPrimitive
  | SSRNode
  | readonly SSRChild[]
  | Iterable<string>
  | AsyncIterable<string | symbol>;

export type SSRChildSource = SSRChild | PromiseLike<unknown>;

export function ssrText(value: unknown): SSRText {
  return {
    kind: "text",
    value: value == null || typeof value === "boolean" ? "" : String(value)
  };
}

export function ssrFragment(...children: SSRChild[]): SSRFragment {
  return { kind: "fragment", children };
}

export function ssrElement(
  tag: string,
  attributes: Readonly<Record<string, unknown>> = {},
  children?: SSRChildSource,
  namespace: SSRElement["namespace"] = "html"
): SSRElement {
  return { kind: "element", tag, attributes, children, namespace };
}
