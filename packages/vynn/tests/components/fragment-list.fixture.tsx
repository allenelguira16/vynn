import { onDestroy, type State } from "@vynn/reactivity";

export type FragmentListItem = { id: string; label: string };

type FragmentRowProps = {
  item: FragmentListItem;
  index: number;
  onRowDestroy: (createdAtIndex: number) => void;
};

function FragmentRow(props: FragmentRowProps) {
  const createdAtIndex = props.index;
  onDestroy(() => props.onRowDestroy(createdAtIndex));

  return (
    <>
      <li data-row={props.item.id} data-part="first">
        {props.item.label}:first:{props.index}
      </li>
      <li data-row={props.item.id} data-part="second">
        {props.item.label}:second:{props.index}
      </li>
    </>
  );
}

export function FragmentList(props: {
  items: State<FragmentListItem[]>;
  onRowDestroy: (createdAtIndex: number) => void;
}) {
  return (
    <ul>
      {props.items.value.map((item, index) => (
        <FragmentRow
          item={item}
          index={index}
          onRowDestroy={props.onRowDestroy}
        />
      ))}
    </ul>
  );
}
