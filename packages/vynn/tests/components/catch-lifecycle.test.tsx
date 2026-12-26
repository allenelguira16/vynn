// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "@vynn/client";
import { onDestroy } from "@vynn/reactivity";
import type { JSX } from "../../src/types/jsx";

import { Catch } from "../../src/components/catch";

function FailingChild(props: { cleanup: () => void }): JSX.Element {
  onDestroy(props.cleanup);
  throw new Error("Child initialization failed");
}

function Fallback(props: { message: string; cleanup: () => void }) {
  onDestroy(props.cleanup);
  return <strong>{props.message}</strong>;
}

function CatchPage(props: {
  childCleanup: () => void;
  fallbackCleanup: () => void;
}) {
  return (
    <Catch
      fallback={(error) => (
        <Fallback message={error.message} cleanup={props.fallbackCleanup} />
      )}
    >
      <FailingChild cleanup={props.childCleanup} />
    </Catch>
  );
}

describe("compiled Catch child lifecycle", () => {
  it("disposes a partially initialized child before mounting its fallback", () => {
    const container = document.createElement("div");
    const childCleanup = vi.fn();
    const fallbackCleanup = vi.fn();

    const unmount = renderToDOM(
      () => (
        <CatchPage
          childCleanup={childCleanup}
          fallbackCleanup={fallbackCleanup}
        />
      ),
      container,
    );

    expect(container.textContent).toBe("Child initialization failed");
    expect(childCleanup).toHaveBeenCalledOnce();
    expect(fallbackCleanup).not.toHaveBeenCalled();

    unmount();

    expect(childCleanup).toHaveBeenCalledOnce();
    expect(fallbackCleanup).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });
});
