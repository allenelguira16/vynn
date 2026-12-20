export const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

let currentNamespace = HTML_NAMESPACE;

/**
 * Runs a render callback in the namespace used by its parent element.
 *
 * Namespace state is scoped to the synchronous child render. Nested inserts
 * restore their parent's namespace when they finish, including across
 * component boundaries.
 */
export function withDOMNamespace<T>(namespace: string, callback: () => T): T {
  if (namespace === currentNamespace) return callback();

  const previous = currentNamespace;
  currentNamespace = namespace;

  try {
    return callback();
  } finally {
    currentNamespace = previous;
  }
}

/**
 * Invokes a two-argument render callback in a DOM namespace without creating
 * a temporary closure around the arguments. High-volume list rendering uses
 * this path so each row does not allocate a wrapper just to enter its namespace.
 */
export function withDOMNamespaceArgs<T, TFirst, TSecond>(
  namespace: string,
  callback: (first: TFirst, second: TSecond) => T,
  first: TFirst,
  second: TSecond,
): T {
  if (namespace === currentNamespace) return callback(first, second);

  const previous = currentNamespace;
  currentNamespace = namespace;

  try {
    return callback(first, second);
  } finally {
    currentNamespace = previous;
  }
}

/** Invokes a callback with an explicit receiver while entering a DOM namespace. */
export function withDOMNamespaceThis<T, TThis>(
  namespace: string,
  callback: (this: TThis) => T,
  thisArg: TThis,
): T {
  if (namespace === currentNamespace) return callback.call(thisArg);

  const previous = currentNamespace;
  currentNamespace = namespace;

  try {
    return callback.call(thisArg);
  } finally {
    currentNamespace = previous;
  }
}

/** Returns the namespace active for the current JSX child render. */
export function getCurrentDOMNamespace(): string {
  return currentNamespace;
}

/** Returns the namespace for a newly created JSX element. */
export function getElementNamespace(tagName: string): string {
  // An SVG root always enters the SVG namespace, even from an HTML parent.
  return tagName === "svg" ? SVG_NAMESPACE : currentNamespace;
}

/** Returns the namespace inherited by an element's children. */
export function getChildDOMNamespace(
  namespace: string | null,
  parentTag: string,
  childTag?: string,
): string {
  const normalizedParentTag = parentTag.toLowerCase();
  const normalizedChildTag = childTag?.toLowerCase();

  // An <svg> child enters the SVG namespace, including inside HTML content
  // and the HTML content hosted by an SVG <foreignObject>.
  if (normalizedChildTag === "svg") {
    return SVG_NAMESPACE;
  }

  // foreignObject is an SVG integration point: its children are HTML.
  if (namespace === SVG_NAMESPACE && normalizedParentTag === "foreignobject") {
    return HTML_NAMESPACE;
  }

  return namespace || HTML_NAMESPACE;
}
