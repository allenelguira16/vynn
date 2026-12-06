import { HTML_NAMESPACE } from "./namespace";

/** Returns the node container that owns an element's authored children. */
export function getElementChildContainer(element: Element): Node {
  return element.namespaceURI === HTML_NAMESPACE && element.localName === "template"
    ? (element as HTMLTemplateElement).content
    : element;
}
