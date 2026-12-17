import { createOwner, disposeOwner, getOwner, runWithOwner, $renderEffect } from "@vynn/reactivity";
import { getOwnerCleanups, NotReadyError } from "@vynn/reactivity/internal";
import {
  createRenderResourceScopeRunner,
  getRenderOwnerResourceScope,
  getRenderHost,
  withRenderAttempt,
  type RenderNode,
  type Renderable,
} from "./host";
import { registerRenderRange, removeRenderRange } from "./range";
import { $nodes } from "./$nodes";

export type RenderCondition = () => unknown;
export type IfOptions = { keepAlive?: boolean };

type IfBranch = {
  key: boolean;
  owner: ReturnType<typeof createOwner>;
  nodes: RenderNode[];
  fragment: RenderNode;
};

/**
 * Compiler conditional primitive. Inactive branches are disposed by default;
 * async boundaries may keep the inactive branch alive while showing fallback.
 */
export function $if(
  condition: RenderCondition,
  consequent: () => Renderable,
  alternate?: () => Renderable,
  options: IfOptions = {},
): RenderNode[] {
  const host = getRenderHost();
  const parentOwner = getOwner();
  const keepAlive = options.keepAlive ?? false;

  if (host.platform === "server") {
    const scopeId = parentOwner
      ? getRenderOwnerResourceScope(parentOwner, true)
      : undefined;
    const resolve = () => {
      const render = () => {
        const value = condition();
        if (value) return consequent();
        if (alternate) return alternate();
        return typeof value === "boolean" ? null : value as Renderable;
      };
      return parentOwner
        ? withRenderAttempt(parentOwner, () => host.resolveChildren(render))
        : host.resolveChildren(render);
    };
    return scopeId
      ? createRenderResourceScopeRunner(scopeId)(resolve)
      : resolve();
  }

  if (!parentOwner) {
    throw new Error("[vynn/render]: $if() must run inside a render Owner.");
  }

  const owner = createOwner(parentOwner);
  const start = host.nodes.createComment("vynn:if:start");
  const end = host.nodes.createComment("vynn:if:end");
  let activeBranch: IfBranch | undefined;
  let activeKey: boolean | undefined;
  const branches = keepAlive ? new Map<boolean, IfBranch>() : undefined;
  let disposed = false;

  registerRenderRange(start, end, owner);

  const createBranch = (key: boolean): IfBranch => {
    const branchOwner = createOwner(owner);
    let content: Renderable;

    if (key) {
      content = runWithOwner(branchOwner, consequent);
    } else if (alternate) {
      content = runWithOwner(branchOwner, alternate);
    } else {
      // Logical && expressions preserve a non-boolean falsy left operand.
      // A boolean false is absence of content, not the text "false".
      content = () => {
        const value = condition();
        return typeof value === "boolean" ? null : value as Renderable;
      };
    }

    const nodes = runWithOwner(branchOwner, () =>
      $nodes(() => content, undefined, branchOwner),
    );

    const branch: IfBranch = {
      key,
      owner: branchOwner,
      nodes,
      fragment: host.nodes.createFragment(),
    };

    branches?.set(key, branch);
    return branch;
  };

  const moveBranch = (
    branch: IfBranch,
    parent: RenderNode,
    before: RenderNode | null,
  ): void => {
    const branchStart = branch.nodes[0];
    const branchEnd = branch.nodes[branch.nodes.length - 1];
    if (!branchStart || !branchEnd) return;

    const currentParent = host.nodes.parent(branchStart);
    if (currentParent && host.nodes.parent(branchEnd) === currentParent) {
      let current: RenderNode | null = branchStart;
      while (current) {
        const next = host.nodes.nextSibling(current);
        host.nodes.insertBefore(parent, current, before);
        if (current === branchEnd) break;
        current = next;
      }
      return;
    }

    for (const node of branch.nodes) host.nodes.insertBefore(parent, node, before);
  };

  const parkBranch = (branch: IfBranch): void => {
    moveBranch(branch, branch.fragment, null);
  };

  const activateBranch = (branch: IfBranch): void => {
    const parent = host.nodes.parent(start);
    if (!parent) return;
    moveBranch(branch, parent, end);
  };

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    removeRenderRange(start, end);
  };

  runWithOwner(owner, () => {
    getOwnerCleanups(owner).push(cleanup);

    $renderEffect(() => {
      let value: unknown;
      try {
        value = condition();
      } catch (cause) {
        // Keep the currently committed branch while an async condition is pending.
        if (cause instanceof NotReadyError) return;
        throw cause;
      }

      const nextKey = !!value;
      if (activeBranch && activeKey === nextKey) return;

      const nextBranch = branches?.get(nextKey) ?? createBranch(nextKey);
      const previousBranch = activeBranch;
      activeBranch = nextBranch;
      activeKey = nextKey;

      if (previousBranch) {
        if (keepAlive) parkBranch(previousBranch);
        else disposeOwner(previousBranch.owner);
      }

      activateBranch(nextBranch);
    });
  });

  return [start, ...(activeBranch?.nodes ?? []), end];
}
