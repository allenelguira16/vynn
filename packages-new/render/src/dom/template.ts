import { getHydrationCursor, claimTemplate } from "../hydration/cursor.js";
import { findHydrationRangeEnd } from "./range.js";
import {
  HTML_NAMESPACE,
  MATHML_NAMESPACE,
  SVG_NAMESPACE,
  type DOMNamespace
} from "./nodes.js";

export interface TemplateBlueprint {
  readonly markup: string;
  readonly namespace: DOMNamespace;
  clone(ownerDocument?: Document): DocumentFragment;
}

function parseTemplate(
  ownerDocument: Document,
  markup: string,
  namespace: DOMNamespace
): HTMLTemplateElement {
  const template = ownerDocument.createElement("template");

  if (namespace === "html") {
    template.innerHTML = markup;
    return template;
  }

  const namespaceURI = namespace === "svg" ? SVG_NAMESPACE : MATHML_NAMESPACE;
  const wrapperName = namespace === "svg" ? "svg" : "math";
  const wrapper = ownerDocument.createElementNS(namespaceURI, wrapperName);
  wrapper.innerHTML = markup;

  let child = wrapper.firstChild;
  while (child) {
    template.content.appendChild(child.cloneNode(true));
    child = child.nextSibling;
  }
  return template;
}

function addClientRangeEnds(fragment: DocumentFragment): void {
  // A template element owns a separate inert DocumentFragment that ordinary
  // TreeWalker traversal never enters. Recurse into each HTML template so
  // dynamic slots nested at any template depth receive their closing anchors.
  const templates: HTMLTemplateElement[] = [];
  const walker = fragment.ownerDocument.createTreeWalker(fragment, 129);
  let current = walker.nextNode();

  while (current) {
    const next = walker.nextNode();

    if (current.nodeType === 1) {
      const element = current as Element;
      if (
        element.namespaceURI === HTML_NAMESPACE &&
        element.localName === "template"
      ) templates.push(element as HTMLTemplateElement);
    } else if (current.nodeType === 8) {
      const comment = current as Comment;
      if (
        comment.data.startsWith("vynn:") &&
        !findHydrationRangeEnd(comment)
      ) {
        const id = comment.data.slice("vynn:".length);
        comment.parentNode?.insertBefore(
          fragment.ownerDocument.createComment("/vynn:" + id),
          comment.nextSibling
        );
      }
    }

    current = next;
  }

  for (const template of templates) {
    addClientRangeEnds(template.content);
  }
}

/** Module-scoped blueprint with a weak per-Document parsed-template cache. */
export function template(
  markup: string,
  namespace: DOMNamespace = "html"
): TemplateBlueprint {
  const parsedByDocument = new WeakMap<Document, HTMLTemplateElement>();

  return Object.freeze({
    markup,
    namespace,
    clone(ownerDocument: Document = document): DocumentFragment {
      let parsed = parsedByDocument.get(ownerDocument);
      if (!parsed) {
        parsed = parseTemplate(ownerDocument, markup, namespace);
        parsedByDocument.set(ownerDocument, parsed);
      }

      if (getHydrationCursor()) {
        const claimed = claimTemplate(parsed.content.cloneNode(true) as DocumentFragment);
        if (claimed) return claimed;
      }

      const fragment = parsed.content.cloneNode(true) as DocumentFragment;
      addClientRangeEnds(fragment);
      return fragment;
    }
  });
}

export function mountTemplate(
  blueprint: TemplateBlueprint,
  parent: Node,
  before: Node | null = null
): Node | null {
  const fragment = blueprint.clone(
    parent.ownerDocument ?? (parent.nodeType === 9 ? parent as Document : document)
  );
  const first = fragment.firstChild;
  parent.insertBefore(fragment, before);
  return first;
}
