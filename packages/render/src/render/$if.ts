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
  registerOwnerNode,
  removeManagedNode,
  unregisterOwnerNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { createManagedRange, type ManagedRange } from "../dom/managed-range";
import {
  appendRenderNode,
  createRenderFragment,
  createRenderText,
  getRenderNodeFirstChild,
  getRenderNodeNextSibling,
  getRenderNodeParent,
  insertRenderNodeBefore as insertRenderNode,
  setRenderText,
} from "../dom/node-operations";
import { resolveNode, resolveSSRChild } from "./resolve-node";

/**
 * Inactive branches are disposed by default. Async boundaries may opt into
 * keeping their content alive while a fallback is displayed.
 */
type IfBranch = {
  owner: Owner;
  range: ManagedRange;
  fragment: DocumentFragment;
  nodes: Node[];
  shortCircuitText?: Text;
};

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

      function removeBranchRange(
        range: ManagedRange,
        fragment: DocumentFragment,
        branchOwner: Owner,
      ): void {
        const remove = (node: Node) =>
          removeManagedNode(node, {
            scopeOwner: branchOwner,
            disposeOwners: false,
          });

        if (range.remove(remove)) return;

        // Invalid or detached ranges can only be cleaned from the parking
        // fragment. Keep this fallback for partially constructed branches.
        let child = getRenderNodeFirstChild(fragment);
        while (child) {
          const next = getRenderNodeNextSibling(child);
          remove(child);
          child = next;
        }

        remove(range.start);
        remove(range.end);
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
            const start = createRenderText("");
            const end = createRenderText("");
            const range = createManagedRange(start, end);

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
                  : createRenderText(renderShortCircuitValue(value))
                : undefined;

            const content = key
              ? renderInNamespace(() => resolveNode(consequent))
              : alternate
                ? renderInNamespace(() => resolveNode(alternate))
                : shortCircuitText
                  ? [shortCircuitText]
                  : [];

            for (const node of content) {
              if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
            }

            const nodes = [start, ...content, end];
            const fragment = createRenderFragment();

            // During hydration, the initial branch can contain SSR nodes that must
            // stay in their original DOM positions. A fresh CSR branch still starts
            // in a fragment, preserving the normal branch lifecycle.
            if (parkInFragment) {
              for (const node of nodes) appendRenderNode(fragment, node);
            }

            const branch: IfBranch = {
              owner,
              range,
              fragment,
              nodes,
              shortCircuitText,
            };

            // Disposing the branch also removes its complete DOM range. This runs
            // after descendant owners and branch effects have been cleaned up.
            getOwnerCleanups(owner).push(() => {
              if (branches?.get(key) === branch) branches.delete(key);
              removeBranchRange(range, fragment, owner);
            });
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
            setRenderText(currentText, text);
          } else {
            const nextText = createRenderText(text);
            if (!hasRegisteredOwnerNode(nextText)) registerOwnerNode(nextText, branch.owner);
            const endIndex = branch.nodes.indexOf(branch.range.end);
            const parent = getRenderNodeParent(branch.range.end);

            if (parent) insertRenderNode(parent, nextText, branch.range.end);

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
        const parent = branch.range.getParent();

        // The branch is already parked or hasn't been inserted yet.
        if (!parent || parent === branch.fragment) {
          return;
        }

        // Move the complete live range, not branch.nodes. Nested $nodes
        // may have inserted siblings after that array was created.
        branch.range.moveTo(branch.fragment);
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
