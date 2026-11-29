/** @jsxImportSource vynn */

import { Await, Catch, Portal, lazy, type JSX } from "vynn";

declare const portalMount: HTMLDivElement;

const awaitView = (
  <Await fallback={<span>Loading</span>}>
    <strong>Ready</strong>
  </Await>
);

// @ts-expect-error Await requires its children prop.
const invalidAwait = <Await fallback="Loading" />;

const catchView = (
  <Catch
    fallback={(error, reset) => {
      const typedError: Error = error;
      const typedReset: () => void = reset;

      return <span onClick={() => typedReset()}>{typedError.message}</span>;
    }}
  >
    <span>Content</span>
  </Catch>
);

// @ts-expect-error Catch requires its children prop.
const invalidCatch = <Catch fallback={() => <span>Fallback</span>} />;

const portalView = (
  <Portal mount={portalMount}>
    <span>Rendered outside the parent</span>
  </Portal>
);

// @ts-expect-error Portal mount must be a DOM Element.
const invalidPortal = <Portal mount="/outside" />;

type PanelProps = { title: string };
const LazyPanel = lazy(
  async () => ({
    Panel: (props: PanelProps): JSX.Element => <h2>{props.title}</h2>,
  }),
  "Panel",
);

const namedLazyView = <LazyPanel title="Named export" />;
// @ts-expect-error Named lazy exports preserve the component's props.
const invalidNamedLazyView = <LazyPanel title={42} />;

void [
  awaitView,
  invalidAwait,
  catchView,
  invalidCatch,
  portalView,
  invalidPortal,
  namedLazyView,
  invalidNamedLazyView,
];
