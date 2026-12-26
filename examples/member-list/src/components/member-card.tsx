type MemberCardProps = {
  id: number;
  name: string;
  role: string;
  status: "active" | "away";
  rowIndex: number;
};

export function MemberCard(props: MemberCardProps) {
  return (
    <li
      data-member-id={props.id}
      class="flex items-center justify-between rounded-lg border border-base-300 bg-base-100 p-4 shadow-sm"
    >
      <div>
        <h3 class="font-semibold">{props.name}</h3>
        <p class="text-sm opacity-60">{props.role}</p>
      </div>
      <div class="flex items-center gap-3">
        <span class="text-xs tabular-nums opacity-50">#{props.rowIndex}</span>
        <span
          class={
            "badge " +
            (props.status === "active" ? "badge-success" : "badge-warning")
          }
        >
          {props.status}
        </span>
      </div>
    </li>
  );
}
