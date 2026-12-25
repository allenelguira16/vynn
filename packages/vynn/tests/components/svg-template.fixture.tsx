import type { State } from "@vynn/reactivity";

export function SVGTemplate(props: { value: State<string> }) {
  return (
    <svg viewBox="0 0 24 24" data-svg={props.value.value}>
      <foreignObject>
        <div data-html={props.value.value}>
          {props.value.value}
        </div>
        <svg>
          <circle cx="2" cy="2" r="1" />
        </svg>
      </foreignObject>
    </svg>
  );
}
