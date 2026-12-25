import { $store } from "@vynn/reactivity";

type Row = {
  id: number;
  value: number;
};

type RowsPageProps = {
  rowCount?: number;
};

const INITIAL_ROW_COUNT = 1_000;

function createRows(rowCount = INITIAL_ROW_COUNT): Row[] {
  return Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    value: index + 1,
  }));
}

/**
 * Memory-profile workload for the positional .map() path. It has the same
 * inline row template as RowsPage, but deliberately omits the JSX key.
 */
export default function PositionalRowsPage({
  rowCount = INITIAL_ROW_COUNT,
}: RowsPageProps) {
  const rows = $store(createRows(rowCount));

  return (
    <div class="max-h-[70vh] overflow-auto rounded-box border border-base-300">
      <table class="table table-sm table-zebra">
        <thead class="sticky top-0 z-10">
          <tr>
            <th class="w-24">ID</th>
            <th>Value</th>
          </tr>
        </thead>

        <tbody>
          {rows.map((row) => (
            <tr>
              <td class="font-mono">{row.id}</td>
              <td>Hi key-{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
