import type { State } from "@vynn/reactivity";

export function TableTemplate(props: { value: State<string> }) {
  return (
    <table data-value={props.value.value}>
      <tr>
        <td data-cell={props.value.value}>{props.value.value}</td>
      </tr>
    </table>
  );
}
