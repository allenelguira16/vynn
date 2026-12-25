import type { State } from "@vynn/reactivity";

export function ParserFallbackControls(props: { value: State<string> }) {
  return (
    <section>
      <textarea>{props.value.value}</textarea>
      <select>
        <option value={props.value.value} selected={true}>
          {props.value.value}
        </option>
      </select>
      <pre>{"\n" + props.value.value}</pre>
      <style>{`:root { --vynn-label: "${props.value.value}"; }`}</style>
    </section>
  );
}
