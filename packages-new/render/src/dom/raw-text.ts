import { getHydrationCursor } from "../hydration/cursor.js";
import { toText } from "./nodes.js";

/**
 * Updates parser-sensitive text content without relying on comment anchors.
 * When SSR supplied one text node, its identity is retained across hydration
 * and subsequent reactive updates.
 */
export function setRawTextContent(element: Element, parts: readonly unknown[]): void {
  const value = parts.map(toText).join("");
  const textarea = element.localName === "textarea"
    ? element as HTMLTextAreaElement
    : null;
  const preserveUserValue = Boolean(
    textarea &&
    getHydrationCursor() &&
    textarea.value !== textarea.defaultValue
  );
  const first = element.firstChild;

  if (first?.nodeType === 3) {
    (first as Text).data = value;
    let current = first.nextSibling;
    while (current) {
      const next = current.nextSibling;
      element.removeChild(current);
      current = next;
    }
  } else if (value) {
    const text = element.ownerDocument.createTextNode(value);
    element.replaceChildren(text);
  } else {
    element.replaceChildren();
  }

  if (textarea && !preserveUserValue) textarea.value = value;

  // The opening-tag marker is hydration transport metadata, not an application
  // attribute. Remove it once the matching client binding has claimed the node.
  for (let index = element.attributes.length - 1; index >= 0; index--) {
    const name = element.attributes[index]!.name;
    if (name.startsWith("data-vynn-bind-raw-")) element.removeAttribute(name);
  }
}
