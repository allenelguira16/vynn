import type { JSX } from "../jsx-runtime";

import { isHydrating } from "../client/hydration-runtime";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { $renderEffect, $renderEffectInternal } from "../reactivity/effect";
import { untrack } from "../reactivity/effect";
import {
  createOwner,
  disposeOwner,
  getOwner,
  addOwnerCleanup,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
  unregisterOwnerNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { reconcileRenderedNodes } from "./node-range";
import { resolveNode, resolveSSRChild } from "./resolve-node";

/**
 * Inactive branches are disposed by default. Async boundaries may opt into
 * keeping their content alive while a fallback is displayed.
 */
type IfBranch = {
  owner: Owner;
  start: Comment;
  end: Comment;
  fragment: DocumentFragment;
  nodes: Node[];
  shortCircuitText?: Text;
};

/** Whether a child tree still contains accessors that must be resolved reactively. */
function hasDeferredChildren(value: unknown): boolean {
  if (typeof value === "function") return true;
  return Array.isArray(value) && value.some(hasDeferredChildren);
}

export function $if(
  condition: () => unknown,
  consequent: () => JSX.Element,
  alternate?: () => JSX.Element,
  options: { keepAlive?: boolean } = {},
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderInNamespace = <T>(callback: () => T): T => withDOMNamespace(namespace, callback);

  if (import.meta.env.SSR) {
    return resolveSSRChild(() =>
      renderInNamespace(() => {
        const value = condition();

        if (value) return consequent();
        if (alternate) return alternate();

        // An omitted alternate represents the short-circuit result of an && expression.
        // Boolean results render no content, while falsy values such as 0
        // remain visible as ordinary JSX children.
        return (typeof value === "boolean" ? undefined : value) as JSX.Element;
      }),
    ) as unknown as JSX.Element;
  }

  const marker = document.createTextNode("");
  const owner = createOwner(getOwner(), { identity: false });
  registerOwnerNode(marker, owner);

  try {
    return runWithOwner(owner, () => {
      const keepAlive = options.keepAlive ?? false;
      const branches = keepAlive ? new Map<boolean, IfBranch>() : undefined;

      function isShortCircuitText(value: unknown): value is string | number {
        return typeof value === "string" || typeof value === "number";
      }

      function renderShortCircuitValue(value: string | number): string {
        return String(value);
      }

      function removeBranchRange(
        start: Node,
        end: Node,
        fragment: DocumentFragment,
        branchOwner: Owner,
      ): void {
        const parent = start.parentNode;

        if (!parent || end.parentNode !== parent) {
          while (fragment.firstChild) {
            removeManagedNode(fragment.firstChild, {
              scopeOwner: branchOwner,
              disposeOwners: false,
            });
          }

          removeManagedNode(start, { scopeOwner: branchOwner, disposeOwners: false });
          removeManagedNode(end, { scopeOwner: branchOwner, disposeOwners: false });
          return;
        }

        while (start.nextSibling && start.nextSibling !== end) {
          removeManagedNode(start.nextSibling, {
            scopeOwner: branchOwner,
            disposeOwners: false,
          });
        }

        removeManagedNode(start, { scopeOwner: branchOwner, disposeOwners: false });
        removeManagedNode(end, { scopeOwner: branchOwner, disposeOwners: false });
      }

      function createBranch(
        key: boolean,
        value: unknown,
        claimInitialText = false,
        parkInFragment = true,
      ): IfBranch {
        // Conditional scopes are transparent to hydration identity. They own
        // branch effects/components without shifting descendant owner IDs.
        const owner = createOwner(getOwner(), { identity: false });

        try {
          return runWithOwner(owner, () => {
            const start = document.createTextNode("");
            const end = document.createTextNode("");

            registerOwnerNode(start, owner);
            registerOwnerNode(end, owner);

            // With no alternate callback, the false branch represents the original
            // left operand of an && expression. Only strings/numbers create text.
            // Claim an SSR text node only during the initial render; later branch
            // switches create new nodes rather than consuming unrelated hydration text.
            const shortCircuitText =
              !key && !alternate && isShortCircuitText(value)
                ? claimInitialText
                  ? (renderInNamespace(() => resolveNode(() => renderShortCircuitValue(value)))[0] as Text)
                  : document.createTextNode(renderShortCircuitValue(value))
                : undefined;

            // Evaluate the branch factory once so its structural child tree and
            // component Owners stay stable. Deferred render-slot accessors inside
            // that tree are resolved by a branch-owned computation below.
            const source = key
              ? renderInNamespace(consequent)
              : alternate
                ? renderInNamespace(alternate)
                : undefined;

            let content: Node[] = source === undefined && shortCircuitText
              ? [shortCircuitText]
              : [];
            const nodes: Node[] = [start, end];

            const registerContentNodes = (nextContent: Node[]): void => {
              for (const node of nextContent) {
                if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
              }
            };

            if (source !== undefined && hasDeferredChildren(source)) {
              const renderContent = (): void => {
                const nextContent = renderInNamespace(() =>
                  resolveNode(() => source),
                );
                registerContentNodes(nextContent);

                const parent = start.parentNode;
                if (parent && end.parentNode === parent) {
                  reconcileRenderedNodes(parent, content, nextContent, end, owner);
                }

                content = nextContent;
                const endIndex = nodes.indexOf(end);
                nodes.splice(1, endIndex - 1, ...content);
              };

              runWithOwner(owner, () => $renderEffect(renderContent));
            } else if (source !== undefined) {
              content = renderInNamespace(() => resolveNode(() => source));
              registerContentNodes(content);
              nodes.splice(1, 0, ...content);
            } else {
              registerContentNodes(content);
              nodes.splice(1, 0, ...content);
            }

            const fragment = document.createDocumentFragment();

            // During hydration, the initial branch can contain SSR nodes that must
            // stay in their original DOM positions. A fresh CSR branch still starts
            // in a fragment, preserving the normal branch lifecycle.
            if (parkInFragment) {
              fragment.append(...nodes);
            }

            const branch: IfBranch = {
              owner,
              start,
              end,
              fragment,
              nodes,
              shortCircuitText,
            };

            // Disposing the branch also removes its complete DOM range. This runs
            // after descendant owners and branch effects have been cleaned up.
            addOwnerCleanup(owner, () => {
              if (branches?.get(key) === branch) branches.delete(key);
              removeBranchRange(start, end, fragment, owner);
            }, false);
            branches?.set(key, branch);

            return branch;
          });
        } catch (error) {
          try {
            disposeOwner(owner);
          } catch (cleanupError) {
            throw new AggregateError(
              [error, cleanupError],
              "[Vynn] A conditional branch failed to render and cleanup also failed.",
            );
          }

          throw error;
        }
      }

      function updateShortCircuitValue(branch: IfBranch, value: unknown): void {
        const shouldRenderText = isShortCircuitText(value);
        const currentText = branch.shortCircuitText;

        if (shouldRenderText) {
          const text = renderShortCircuitValue(value);

          if (currentText) {
            currentText.data = text;
          } else {
            const nextText = document.createTextNode(text);
            const endIndex = branch.nodes.indexOf(branch.end);

            branch.end.parentNode?.insertBefore(nextText, branch.end);

            if (endIndex !== -1) {
              branch.nodes.splice(endIndex, 0, nextText);
            }

            branch.shortCircuitText = nextText;
          }

          return;
        }

        if (currentText) {
          removeManagedNode(currentText, { scopeOwner: branch.owner });
          unregisterOwnerNode(currentText, branch.owner);

          const textIndex = branch.nodes.indexOf(currentText);
          if (textIndex !== -1) {
            branch.nodes.splice(textIndex, 1);
          }

          branch.shortCircuitText = undefined;
        }
      }

      function park(branch: IfBranch): void {
        const parent = branch.start.parentNode;

        // The branch is already parked or hasn't been inserted yet.
        if (!parent || parent === branch.fragment) {
          return;
        }

        // Walk the live range, not branch.nodes.
        // Nested $nodes may have inserted siblings after that array was created.
        let node: Node | null = branch.start;

        while (node) {
          const next: Node | null = node.nextSibling;

          branch.fragment.appendChild(node);

          if (node === branch.end) {
            break;
          }

          node = next;
        }
      }

      function activate(branch: IfBranch): void {
        // A queued activation must not reinsert a branch after its parent owner
        // has already disposed it.
        if (branch.owner.disposed) return;

        const parent = marker.parentNode;

        if (!parent) {
          // The containing JSX hasn't inserted the marker yet.
          queueMicrotask(() => {
            if (activeBranch === branch) {
              activate(branch);
            }
          });

          return;
        }

        parent.insertBefore(branch.fragment, marker);
      }

      let initialValue: unknown;

      try {
        initialValue = untrack(condition);
      } catch (error) {
        // Async conditions can suspend on their first read. Start with the false
        // branch and let the render effect retry when the resource settles.
        if (!(error instanceof NotReadyError)) {
          throw error;
        }

        initialValue = false;
      }

      const initialKey = !!initialValue;

      let activeKey = initialKey;
      // Don't detach claimed SSR nodes, but keep the original fragment behavior in CSR.
      let activeBranch = createBranch(initialKey, initialValue, true, !isHydrating());

      $renderEffectInternal(() => {
        const nextValue = condition();
        const nextKey = !!nextValue;

        if (nextKey === activeKey) {
          if (!nextKey && !alternate) {
            updateShortCircuitValue(activeBranch, nextValue);
          }

          return;
        }

        // Resolve/create before modifying the active branch.
        // A thrown NotReadyError leaves the current branch untouched.
        const nextBranch = branches?.get(nextKey) ?? createBranch(nextKey, nextValue);

        if (!nextKey && !alternate) {
          updateShortCircuitValue(nextBranch, nextValue);
        }

        const previousBranch = activeBranch;

        activeKey = nextKey;
        activeBranch = nextBranch;

        if (keepAlive) {
          park(previousBranch);
          activate(nextBranch);
        } else {
          // The branch owner performs lifecycle cleanup synchronously and its
          // finalizer removes the corresponding DOM range.
          try {
            disposeOwner(previousBranch.owner);
          } finally {
            activate(nextBranch);
          }
        }
      });

      addOwnerCleanup(owner, () => {
        removeManagedNode(marker, { scopeOwner: owner, disposeOwners: false });
      }, false);

      return [...activeBranch.nodes, marker];
    });
  } catch (error) {
    try {
      disposeOwner(owner);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "[Vynn] A conditional render failed and its cleanup also failed.",
      );
    }

    throw error;
  }
}
