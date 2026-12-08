import { renderToDOM, type Component } from "./render-to-dom";
import { withHydration } from "./hydration-runtime";
import { setStaticTemplateHydrator } from "../render/template";
import {
  claimHydrationElement,
  claimHydrationText,
  disableHydrationClaims,
  isHydrationElementCompatible,
  registerHydrationSlot,
  skipHydrationToMarker,
  synchronizeHydrationText
} from "./hydration-runtime";

function isSlotMarker(node: Node): node is Comment {
  return node.nodeType === Node.COMMENT_NODE &&
    ((node as Comment).data.startsWith("$v") ||
      (node as Comment).data.startsWith("vynn:slot:"));
}

function getSlotMarkerData(id: string): string {
  if (id.startsWith("start-")) return "$v" + id.slice(6);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

function findMarker(parent: Element, data: string): Comment | undefined {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE && (child as Comment).data === data) {
      return child as Comment;
    }
  }
  return undefined;
}

function hydrateStaticTemplate(root: Element): Element {
  const claimedRoot = claimHydrationElement<Element>();
  if (!claimedRoot) return root;

  let compatible = isHydrationElementCompatible(
    claimedRoot,
    root.localName,
    root.namespaceURI ?? ""
  );

  if (!compatible) {
    claimedRoot.parentNode?.replaceChild(root, claimedRoot);
    disableHydrationClaims();
    return root;
  }

  const hydrateChildren = (expectedParent: Element, actualParent: Element): void => {
    let expected = expectedParent.firstChild;
    let actual: Node | null = actualParent.firstChild;

    while (expected) {
      const nextExpected = expected.nextSibling;

      if (isSlotMarker(expected)) {
        const expectedMarker = expected as Comment;
        const expectedData = expectedMarker.data;
        let markerData = expectedData;

        if (expectedData.startsWith("$vs")) {
          markerData = getSlotMarkerData(expectedData.slice(3));
          const expectedEnd = expected.nextSibling;

          if (
            expectedEnd?.nodeType === Node.COMMENT_NODE &&
            (expectedEnd as Comment).data === markerData
          ) {
            // The paired marker itself is consumed together with the start.
          }
        }

        const actualMarker = findMarker(actualParent, markerData);
        if (!actualMarker) {
          compatible = false;
          expected = nextExpected;
          continue;
        }

        const region: Node[] = [];
        let cursor = actual;

        while (cursor && cursor !== actualMarker) {
          region.push(cursor);
          cursor = cursor.nextSibling;
        }

        registerHydrationSlot(actualMarker, region);
        skipHydrationToMarker(actualMarker);
        actual = actualMarker.nextSibling;

        if (expectedData.startsWith("$vs") && nextExpected?.nodeType === Node.COMMENT_NODE) {
          expected = nextExpected.nextSibling;
        } else {
          expected = nextExpected;
        }
        continue;
      }

      if (expected.nodeType === Node.ELEMENT_NODE) {
        while (actual && actual.nodeType === Node.COMMENT_NODE) {
          actual = actual.nextSibling;
        }

        const expectedElement = expected as Element;

        if (
          actualParent.localName === "head" &&
          (expectedElement.localName === "title" ||
            expectedElement.localName === "meta" ||
            expectedElement.localName === "link")
        ) {
          const existingMetadata = Array.from(actualParent.children).find(
            element => element.localName === expectedElement.localName
          );
          if (existingMetadata) actual = existingMetadata.nextSibling;
          expected = nextExpected;
          continue;
        }

        const actualElement = claimHydrationElement<Element>();

        if (
          !isHydrationElementCompatible(
            actualElement,
            expectedElement.localName,
            expectedElement.namespaceURI ?? ""
          ) ||
          actualElement !== actual
        ) {
          compatible = false;
        } else if (actualElement) {
          hydrateChildren(expectedElement, actualElement);
          actual = actualElement.nextSibling;
        }
      } else if (expected.nodeType === Node.TEXT_NODE) {
        while (actual && actual.nodeType === Node.COMMENT_NODE) {
          actual = actual.nextSibling;
        }

        const claimedText = claimHydrationText();
        if (
          !synchronizeHydrationText(claimedText, expected.nodeValue ?? "") ||
          claimedText !== actual
        ) {
          compatible = false;
        } else if (claimedText) {
          actual = claimedText.nextSibling;
        }
      } else if (
        expected.nodeType === Node.COMMENT_NODE &&
        (expected as Comment).data === "$0"
      ) {
        while (actual && actual.nodeType === Node.COMMENT_NODE) {
          actual = actual.nextSibling;
        }
        const claimedText = claimHydrationText();
        if (!claimedText || claimedText !== actual) compatible = false;
        else actual = claimedText.nextSibling;
      }

      expected = nextExpected;
    }

    // Ignore user comments, but an unclaimed Vynn slot marker or element/text
    // means the server tree contains content the client template did not claim.
    while (actual && actual.nodeType === Node.COMMENT_NODE && !isSlotMarker(actual)) {
      actual = actual.nextSibling;
    }
    if (actual) compatible = false;
  };

  hydrateChildren(root, claimedRoot);

  if (compatible) return claimedRoot;

  claimedRoot.parentNode?.replaceChild(root, claimedRoot);
  disableHydrationClaims();
  return root;
}

setStaticTemplateHydrator(hydrateStaticTemplate);

export function hydrateToDOM<P>(
  component: Component<P>,
  target: Element,
  props?: P
): () => void {
  if (!target || typeof target.insertBefore !== "function") {
    throw new TypeError("[vynn/core] hydrateToDOM() requires a DOM mount element.");
  }

  return withHydration(target, () => renderToDOM(component, target, props));
}
