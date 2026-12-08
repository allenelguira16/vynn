export const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

let currentNamespace = HTML_NAMESPACE;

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

export function getCurrentDOMNamespace(): string {
  return currentNamespace;
}

export function getElementNamespace(tagName: string): string {
  return tagName.toLowerCase() === "svg" ? SVG_NAMESPACE : currentNamespace;
}

export function getChildDOMNamespace(
  namespace: string | null,
  parentTag: string,
  childTag?: string
): string {
  const parent = parentTag.toLowerCase();
  const child = childTag?.toLowerCase();

  if (child === "svg") return SVG_NAMESPACE;
  if (namespace === SVG_NAMESPACE && parent === "foreignobject") return HTML_NAMESPACE;

  return namespace || HTML_NAMESPACE;
}
