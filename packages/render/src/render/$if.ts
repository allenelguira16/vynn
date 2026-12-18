import type { JSX } from "../jsx-runtime";

import { isHydrating } from "../client/hydration-runtime";
import { NotReadyError } from "@vynn/reactivity";
import { $renderEffectInternal } from "@vynn/reactivity";
import { untrack } from "@vynn/reactivity";
import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import {
  hasRegisteredOwnerNode,
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  registerOwnerNode,
  removeManagedNode,
  unregisterOwnerNode,
} from "./$cmpnt.util";
import {
  getRenderNodeNextSibling,
  getRenderNodeParent,
  insertRenderNode,
  reconcileNodeRange,
  registerNodeRange,
  removeNodeRange,
} from "./node-range";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { resolveNode, resolveSSRChild } from "./resolve-node";

/**
 * Inactive branches are disposed by default. Async boundaries may opt into
 * keeping their content alive while a fallback is displayed.
 */
function createRenderText(value: string): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText(value) : document.createTextNode(value)) as Text;
}

function createRenderFragment(): DocumentFragment {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations?.createFragment
    ? operations.createFragment()
    : document.createDocumentFragment()) as DocumentFragment;
}

function setRenderText(node: Text, value: string): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) operations.setText(node, value);
  else node.data = value;
}

function appendRenderNode(parent: Node, node: Node): void {
  insertRenderNode(parent, node, null);
}

type IfBranch = {
  owner: Owner;
  start: Text;
  end: Text;
  fragment: DocumentFragment;
  nodes: Node[];
  shortCircuitText?: Text;
};

export function $if(
  condition: () => unknown,
  consequent: () => JSX.Element,
  alternate?: () => JSX.Element,
  options: {
    keepAlive?: boolean;
    /** @internal Configures the error/context scope owned by each branch. */
    onBranchOwner?: (owner: Owner, active: boolean) => void;
  } = {},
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

  const marker = createRenderText("");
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

      function createBranch(
        key: boolean,
        value: unknown,
        claimInitialText = false,
        parkInFragment = true,
      ): IfBranch {
        // Conditional scopes are transparent to hydration identity. They own
        // branch effects/components without shifting descendant owner IDs.
        const branchOwner = createOwner(getOwner(), { identity: false });

        try {
          return runWithOwner(branchOwner, () => {
            options.onBranchOwner?.(branchOwner, key);

            const start = createRenderText("");
            const end = createRenderText("");

            registerOwnerNode(start, branchOwner);
            registerOwnerNode(end, branchOwner);
            registerNodeRange(start, end);

            // With no alternate callback, the false branch represents the original
            // left operand of an && expression. Only strings/numbers create text.
            // Claim an SSR text node only during the initial render; later branch
            // switches create new nodes rather than consuming unrelated hydration text.
            const shortCircuitText =
              !key && !alternate && isShortCircuitText(value)
                ? claimInitialText
                  ? (renderInNamespace(() => resolveNode(() => renderShortCircuitValue(value)))[0] as Text)
                  : createRenderText(renderShortCircuitValue(value))
                : undefined;

            const nodes = shortCircuitText
              ? [start, shortCircuitText, end]
              : [start, end];
            const fragment = createRenderFragment();

            // During hydration, the initial branch can contain SSR nodes that must
            // stay in their original DOM positions. A fresh CSR branch still starts
            // in a fragment, preserving the normal branch lifecycle.
            if (parkInFragment) {
              for (const node of nodes) appendRenderNode(fragment, node);
            }

            const branch: IfBranch = {
              owner: branchOwner,
              start,
              end,
              fragment,
              nodes,
              shortCircuitText,
            };

            // Disposing the branch also removes its complete DOM range. This runs
            // after descendant owners and branch effects have been cleaned up.
            getOwnerCleanups(branchOwner).push(() => {
              if (branches?.get(key) === branch) branches.delete(key);
              removeNodeRange(start, end, branchOwner);
            });
            branches?.set(key, branch);

            if (shortCircuitText && !hasRegisteredOwnerNode(shortCircuitText)) {
              registerOwnerNode(shortCircuitText, branchOwner);
            }

            // The branch owns the reactive expression. Its render generation
            // owns anything created while evaluating that expression, allowing
            // replaced components and lifecycle callbacks to be disposed without
            // destroying the branch itself.
            if (key || alternate) {
              let renderOwner: Owner | undefined;

              $renderEffectInternal(() => {
                const previousRenderOwner = renderOwner;
                const nextRenderOwner = createOwner(branchOwner, { identity: false });
                let nextNodes: Node[];

                try {
                  nextNodes = runWithOwner(nextRenderOwner, () =>
                    renderInNamespace(() =>
                      resolveNode(key ? consequent : alternate!),
                    ),
                  );
                } catch (error) {
                  try {
                    disposeOwner(nextRenderOwner);
                  } catch (cleanupError) {
                    throw new AggregateError(
                      [error, cleanupError],
                      "[Vynn] A conditional branch render failed and its generation cleanup also failed.",
                    );
                  }

                  throw error;
                }

                for (const node of nextNodes) {
                  if (
                    !hasRegisteredOwnerNodeInScope(node, nextRenderOwner) &&
                    !hasRegisteredOwnerNodeOutsideScope(node, previousRenderOwner)
                  ) {
                    registerOwnerNode(node, nextRenderOwner);
                  }
                }

                branch.nodes.splice(0, branch.nodes.length, start, ...nextNodes, end);
                renderOwner = nextRenderOwner;

                if (
                  getRenderNodeParent(start) &&
                  getRenderNodeParent(start) === getRenderNodeParent(end)
                ) {
                  reconcileNodeRange(start, end, nextNodes, branchOwner);
                }

                if (previousRenderOwner && !previousRenderOwner.disposed) {
                  disposeOwner(previousRenderOwner);
                }
              });
            }

            return branch;
          });
        } catch (error) {
          try {
            disposeOwner(branchOwner);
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
            setRenderText(currentText, text);
          } else {
            const nextText = createRenderText(text);
            const endIndex = branch.nodes.indexOf(branch.end);
            const parent = getRenderNodeParent(branch.end);

            if (parent) insertRenderNode(parent, nextText, branch.end);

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
        const parent = getRenderNodeParent(branch.start);

        // The branch is already parked or hasn't been inserted yet.
        if (!parent || parent === branch.fragment) {
          return;
        }

        // Walk the live range, not branch.nodes.
        // Nested child slots may have inserted siblings after that array was created.
        let node: Node | null = branch.start;

        while (node) {
          const next: Node | null = getRenderNodeNextSibling(node);

          appendRenderNode(branch.fragment, node);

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

        const parent = getRenderNodeParent(marker);

        if (!parent) {
          // The containing JSX hasn't inserted the marker yet.
          queueMicrotask(() => {
            if (activeBranch === branch) {
              activate(branch);
            }
          });

          return;
        }

        insertRenderNode(parent, branch.fragment, marker);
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

      getOwnerCleanups(owner).push(() => {
        removeManagedNode(marker, { scopeOwner: owner, disposeOwners: false });
      });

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
