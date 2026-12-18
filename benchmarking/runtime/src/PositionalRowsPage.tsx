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

function RowItem({ row }: { row: Row }) {
  return (
    <tr>
      <td class="font-mono">{row.id}</td>
      <td>Hi key-{row.value}</td>
    </tr>
  );
}

/**
 * Memory-profile workload for the default positional .map() path. It has the
 * same DOM and row component shape as RowsPage, but deliberately has no JSX key.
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
            <RowItem row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
