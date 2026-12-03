type IconProps = {
  class?: string;
};

const iconAttributes = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.8,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
  focusable: "false",
} as const;

export function SearchIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </svg>
  );
}

export function NotesIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <path d="m16 3 5 5-4 1-4 4 1 4-2 2-4-7-7-4 2-2 4 1 4-4 1-4Z" />
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h10l1-14" />
      <path d="M10 11v5M14 11v5" />
    </svg>
  );
}

export function PencilIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <path d="m16 4 4 4M4 20l4-.8L19 8.2a2.1 2.1 0 0 0-3-3L5 16.2 4 20Z" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg {...iconAttributes} class={props.class ?? "size-5"}>
      <path d="M19 12H5m7 7-7-7 7-7" />
    </svg>
  );
}
