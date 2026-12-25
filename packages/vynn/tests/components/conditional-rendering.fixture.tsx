import { onDestroy, type State } from "@vynn/reactivity";

export type ConditionalFixtureProps = {
  visible: State<boolean>;
  label: State<string>;
  onOpenDestroy: () => void;
  onClosedDestroy: () => void;
};

function OpenBranch(props: Pick<ConditionalFixtureProps, "label" | "onOpenDestroy">) {
  onDestroy(props.onOpenDestroy);
  return <span data-branch="open">{props.label.value}</span>;
}

function ClosedBranch(props: Pick<ConditionalFixtureProps, "onClosedDestroy">) {
  onDestroy(props.onClosedDestroy);
  return <em data-branch="closed">Closed</em>;
}

export function ConditionalPage(props: ConditionalFixtureProps) {
  return (
    <section>
      {props.visible.value
        ? <OpenBranch label={props.label} onOpenDestroy={props.onOpenDestroy} />
        : <ClosedBranch onClosedDestroy={props.onClosedDestroy} />}
    </section>
  );
}
