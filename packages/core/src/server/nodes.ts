import { HTML_NAMESPACE, getElementNamespace } from "../render/namespace";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { getOwner, runWithOwner } from "../life-cycle/owner";

export abstract class SSR_NODE {
  parent: SSR_ELEMENT | null = null;

  get nextSibling(): SSR_NODE | null {
    if (!this.parent) return null;
    const index = this.parent.children.indexOf(this);
    return index < 0 ? null : this.parent.children[index + 1] ?? null;
  }

  get previousSibling(): SSR_NODE | null {
    if (!this.parent) return null;
    const index = this.parent.children.indexOf(this);
    return index <= 0 ? null : this.parent.children[index - 1] ?? null;
  }
}

export class SSR_ELEMENT extends SSR_NODE {
  readonly children: SSR_NODE[] = [];
  readonly attributes: Record<string, string> = {};
  innerHTML?: string;
  rawTextContent?: string;

  constructor(
    public readonly type: string,
    public readonly namespaceURI: string = getElementNamespace(type)
  ) {
    super();
  }

  get firstChild(): SSR_NODE | null {
    return this.children[0] ?? null;
  }

  get lastChild(): SSR_NODE | null {
    return this.children.at(-1) ?? null;
  }

  appendChild<T extends SSR_NODE>(child: T): T {
    this.insertBefore(child, null);
    return child;
  }

  insertBefore<T extends SSR_NODE>(child: T, before: SSR_NODE | null): T {
    if (child === before) return child;
    if (before !== null && before.parent !== this) {
      throw new Error("[vynn/core] The SSR reference node is not a child of this element.");
    }

    assertCanInsert(this, child);
    child.parent?.removeChild(child);
    const index = before === null ? -1 : this.children.indexOf(before);

    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);

    child.parent = this;
    return child;
  }

  removeChild<T extends SSR_NODE>(child: T): T {
    const index = this.children.indexOf(child);
    if (index === -1) throw new Error("[vynn/core] The SSR node is not a child of this element.");
    this.children.splice(index, 1);
    child.parent = null;
    return child;
  }

  replaceChild<T extends SSR_NODE>(next: T, previous: SSR_NODE): SSR_NODE {
    if (next === previous) return previous;

    const index = this.children.indexOf(previous);
    if (index === -1) throw new Error("[vynn/core] The SSR node is not a child of this element.");

    assertCanInsert(this, next);
    next.parent?.removeChild(next);

    // Moving a sibling out of this parent can shift the replacement index.
    const replacementIndex = this.children.indexOf(previous);
    this.children[replacementIndex] = next;
    previous.parent = null;
    next.parent = this;
    return previous;
  }
}

function assertCanInsert(parent: SSR_ELEMENT, child: SSR_NODE): void {
  let ancestor: SSR_NODE | null = parent;

  while (ancestor) {
    if (ancestor === child) {
      throw new Error("[vynn/core] Cannot create a cycle in the SSR node tree.");
    }
    ancestor = ancestor.parent;
  }

  if (parent.innerHTML !== undefined || parent.rawTextContent !== undefined) {
    throw new Error("[vynn/core] An element with raw content cannot have children.");
  }
}

export class SSR_TEXT extends SSR_NODE {
  constructor(public value: string) {
    super();
  }
}

export class SSR_COMMENT extends SSR_NODE {
  constructor(public value: string) {
    super();
  }
}

export class SSR_ASYNC extends SSR_NODE {
  constructor(
    public readonly fallback: () => SSR_NODE[],
    public readonly children: () => SSR_NODE[],
    public readonly promises: Promise<unknown>[]
  ) {
    super();
  }
}

export class SSR_ERROR_BOUNDARY extends SSR_NODE {
  constructor(
    public readonly children: () => SSR_NODE[],
    public readonly fallback: (error: Error) => SSR_NODE[]
  ) {
    super();
  }
}

export function createSSRNode(type: string, namespace = getElementNamespace(type)): SSR_ELEMENT {
  return new SSR_ELEMENT(type, namespace || HTML_NAMESPACE);
}

export function createSSRText(value: string): SSR_TEXT {
  return new SSR_TEXT(value);
}

export function createSSRComment(value: string): SSR_COMMENT {
  return new SSR_COMMENT(value);
}

export function createSSRAsync(
  fallback: () => SSR_NODE[],
  children: () => SSR_NODE[],
  promises: Promise<unknown>[]
): SSR_ASYNC {
  const owner = getOwner();

  return new SSR_ASYNC(
    () => owner ? runWithOwner(owner, fallback) : fallback(),
    () => owner ? runWithOwner(owner, children) : children(),
    promises
  );
}

export function createSSRErrorBoundary(
  children: () => SSR_NODE[],
  fallback: (error: Error) => SSR_NODE[]
): SSR_ERROR_BOUNDARY {
  const owner = getOwner();

  return new SSR_ERROR_BOUNDARY(
    () => owner ? runWithOwner(owner, children) : children(),
    error => owner ? runWithOwner(owner, () => fallback(error)) : fallback(error)
  );
}

export function isSSRNode(value: unknown): value is SSR_NODE {
  return value instanceof SSR_NODE;
}

export function resolveSSRNodes(value: unknown): SSR_NODE[] {
  const nodes: SSR_NODE[] = [];

  const visit = (child: unknown): void => {
    if (child === null || child === undefined || typeof child === "boolean") return;

    if (typeof child === "function") {
      visit((child as () => unknown)());
      return;
    }

    if (Array.isArray(child)) {
      for (const nested of child) visit(nested);
      return;
    }

    if (isSSRNode(child)) {
      nodes.push(child);
      return;
    }

    if (typeof child === "string" || typeof child === "number" || typeof child === "bigint") {
      nodes.push(createSSRText(String(child)));
      return;
    }

    throw new TypeError(
      "[vynn/core] Server rendering received a value that is not a JSX node: " +
      Object.prototype.toString.call(child)
    );
  };

  visit(value);
  return nodes;
}


/**
 * Resolve a server child expression. When a resource suspends, retain the
 * pending Promise in an async node and retry the exact expression after it
 * settles. Nested boundaries can add further pending work on each retry.
 */
export function resolveSSRChild(
  render: () => unknown,
  fallback: () => SSR_NODE[] = () => []
): SSR_NODE[] {
  const owner = getOwner();
  const invoke = () => owner ? runWithOwner(owner, render) : render();

  try {
    return resolveSSRNodes(invoke());
  } catch (error) {
    if (!(error instanceof NotReadyError)) throw error;

    return [
      createSSRAsync(
        fallback,
        () => owner
          ? runWithOwner(owner, () => resolveSSRChild(render, fallback))
          : resolveSSRChild(render, fallback),
        [error.promise]
      )
    ];
  }
}
