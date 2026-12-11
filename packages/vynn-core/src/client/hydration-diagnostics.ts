/**
 * Development diagnostics for recovering from server/client DOM mismatches.
 *
 * These helpers stay internal to the renderer. Hydration remains best-effort:
 * compatible nodes are reused, incompatible nodes are replaced, and text
 * nodes are synchronized to the client render.
 */

const claimedHydrationElements = new WeakSet<Element>();

type HydrationDiagnostic = {
  kind: "element" | "text" | "attribute";
  expected: string;
  actual: string;
  node?: Node;
};

const diagnosticTransactions: HydrationDiagnostic[][] = [];

function emitHydrationDiagnostic(diagnostic: HydrationDiagnostic): void {
  console.warn(
    `[Vynn] Hydration mismatch: expected ${diagnostic.kind} ${JSON.stringify(diagnostic.expected)}, received ${JSON.stringify(diagnostic.actual)}.`,
    diagnostic.node,
  );
}

/** Buffer warnings emitted by speculative child renders until they commit. */
export function beginHydrationDiagnostics(): number {
  diagnosticTransactions.push([]);
  return diagnosticTransactions.length;
}

/** Publish diagnostics from a successful speculative render. */
export function commitHydrationDiagnostics(transaction: number): void {
  if (diagnosticTransactions.length !== transaction) {
    throw new Error("[Vynn]: Hydration diagnostics transactions must commit in stack order.");
  }

  const diagnostics = diagnosticTransactions.pop()!;
  const parent = diagnosticTransactions.at(-1);

  if (parent) parent.push(...diagnostics);
  else for (const diagnostic of diagnostics) emitHydrationDiagnostic(diagnostic);
}

/** Discard diagnostics from a speculative render that suspended or failed. */
export function rollbackHydrationDiagnostics(transaction: number): void {
  if (diagnosticTransactions.length !== transaction) {
    throw new Error("[Vynn]: Hydration diagnostics transactions must roll back in stack order.");
  }

  diagnosticTransactions.pop();
}

function warnHydrationMismatch(
  kind: "element" | "text" | "attribute",
  expected: string,
  actual: string,
  node?: Node,
): void {
  const diagnostic = { kind, expected, actual, node };
  const transaction = diagnosticTransactions.at(-1);

  if (transaction) transaction.push(diagnostic);
  else emitHydrationDiagnostic(diagnostic);
}

/**
 * Checks whether a claimed SSR element can be reused for the client template.
 * Incompatible server elements are detached so the normal insertion path can
 * place the newly-created client element in their position.
 */
export function isHydrationElementCompatible(
  node: Element | undefined,
  expectedTag: string,
  expectedNamespace: string | null,
): boolean {
  if (!node) {
    warnHydrationMismatch("element", `<${expectedTag}>`, "no server-rendered element");
    return false;
  }

  if (node.localName !== expectedTag.toLowerCase() || node.namespaceURI !== expectedNamespace) {
    const actual = `<${node.localName}> in namespace ${JSON.stringify(node.namespaceURI)}`;
    const expected = `<${expectedTag}> in namespace ${JSON.stringify(expectedNamespace)}`;

    warnHydrationMismatch("element", expected, actual, node);
    node.parentNode?.removeChild(node);
    return false;
  }

  claimedHydrationElements.add(node);
  return true;
}

/**
 * Reports an attribute difference before the normal reactive attribute effect
 * applies the client value.
 */
export function diagnoseHydrationAttribute(
  element: Element,
  name: string,
  expectedValue: string | null,
): void {
  if (!claimedHydrationElements.has(element)) return;

  const actualValue = element.getAttribute(name);

  if (actualValue !== expectedValue) {
    warnHydrationMismatch(
      "attribute",
      `${name}=${JSON.stringify(expectedValue)}`,
      `${name}=${JSON.stringify(actualValue)}`,
      element,
    );
  }
}

/**
 * Checks and repairs a claimed text node. Text differences are recoverable
 * without replacing the node, so existing references and DOM position survive.
 */
export function synchronizeHydrationText(
  node: Text | undefined,
  expectedText: string,
): node is Text {
  if (!node) {
    warnHydrationMismatch("text", expectedText, "no server-rendered text node");
    return false;
  }

  if (node.data !== expectedText) {
    warnHydrationMismatch("text", expectedText, node.data, node);
    node.data = expectedText;
  }

  return true;
}
