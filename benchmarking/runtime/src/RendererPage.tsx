import { batch, $store } from "vynn";
import { $nodes } from "vynn/render";
import { createOwner } from "../../../packages/vynn-core/src/life-cycle/owner";
import { createStateValue } from "../../../packages/vynn-core/src/reactivity/state";

type Row = {
  id: number;
  value: number;
};

function createRows(rowCount: number): Row[] {
  return Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    value: index + 1,
  }));
}

function RowItem({ row }: { row: Row }) {
  return (
    <tr>
      <td>{row.id}</td>
      <td>Hi key-{row.value}</td>
    </tr>
  );
}

/**
 * Creates a keyed component-list workload with the same table shape used by
 * the Solid comparison. The returned controls mutate the same reactive store
 * that the rendered list observes.
 */
export function createRendererHarness(rowCount: number) {
  let rows: Row[] = [];
  let nextId = rowCount + 1;

  const App = () => {
    rows = $store(createRows(rowCount));

    return (
      <table>
        <tbody>
          {rows.map((row) => (
            <RowItem key={row.id} row={row} />
          ))}
        </tbody>
      </table>
    );
  };

  return {
    App,
    updateOne(): void {
      const index = Math.floor(rows.length / 2);
      rows[index]!.value++;
    },
    updateAll(): void {
      batch(() => {
        for (let index = 0; index < rows.length; index++) {
          rows[index]!.value++;
        }
      });
    },
    reverse(): void {
      rows.reverse();
    },
    append(count: number): void {
      const additions = Array.from({ length: count }, () => {
        const row = { id: nextId, value: nextId };
        nextId++;
        return row;
      });
      rows.push(...additions);
    },
    removeFirst(count: number): Row[] {
      return rows.splice(0, count);
    },
    removeLast(count: number): Row[] {
      return rows.splice(-count, count);
    },
    prepend(items: Row[]): void {
      rows.unshift(...items);
    },
    get length(): number {
      return rows.length;
    },
    get firstRow(): Row | undefined {
      return rows[0];
    },
    get middleRow(): Row | undefined {
      return rows[Math.floor(rows.length / 2)];
    },
    get lastRow(): Row | undefined {
      return rows[rows.length - 1];
    },
  };
}


/** Same reactive workload without a nested component boundary. */
export function createInlineRendererHarness(rowCount: number) {
  let rows: Row[] = [];

  const App = () => {
    rows = $store(createRows(rowCount));
    return (
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.id}</td>
              <td>Hi key-{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  return {
    App,
    updateOne(): void {
      const index = Math.floor(rows.length / 2);
      rows[index]!.value++;
    },
    updateAll(): void {
      batch(() => {
        for (let index = 0; index < rows.length; index++) {
          rows[index]!.value++;
        }
      });
    },
    reverse(): void {
      rows.reverse();
    },
    append(count: number): void {
      const additions = Array.from({ length: count }, (_, index) => ({
        id: rowCount + index + 1,
        value: rowCount + index + 1,
      }));
      rows.push(...additions);
    },
    removeFirst(count: number): Row[] {
      return rows.splice(0, count);
    },
    removeLast(count: number): Row[] {
      return rows.splice(-count, count);
    },
    prepend(items: Row[]): void {
      rows.unshift(...items);
    },
    get length(): number {
      return rows.length;
    },
    get firstRow(): Row | undefined {
      return rows[0];
    },
    get middleRow(): Row | undefined {
      return rows[Math.floor(rows.length / 2)];
    },
    get lastRow(): Row | undefined {
      return rows[rows.length - 1];
    },
  };
}


/** A single component row without the keyed-list/$nodes wrapper. */
export function createDirectComponentHarness() {
  const row = $store({ id: 1, value: 1 });

  const App = () => (
    <table>
      <tbody>
        <RowItem row={row} />
      </tbody>
    </table>
  );

  return {
    App,
    updateOne(): void {
      row.value++;
    },
    updateAll(): void {
      row.value++;
    },
    reverse(): void {},
    append(): void {},
    removeFirst(): Row[] {
      return [];
    },
    removeLast(): Row[] {
      return [];
    },
    prepend(): void {},
    get length(): number {
      return 1;
    },
    get firstRow(): Row {
      return row;
    },
    get middleRow(): Row {
      return row;
    },
    get lastRow(): Row {
      return row;
    },
  };
}


/** A component rendered by a standalone $nodes range, outside $for. */
export function createNodesComponentHarness() {
  const row = $store({ id: 1, value: 1 });

  const App = () => {
    const nodes = $nodes(() => <RowItem row={row} />);
    return (
      <table>
        <tbody>{nodes}</tbody>
      </table>
    );
  };

  return {
    App,
    updateOne(): void {
      row.value++;
    },
    updateAll(): void {
      row.value++;
    },
    reverse(): void {},
    append(): void {},
    removeFirst(): Row[] {
      return [];
    },
    removeLast(): Row[] {
      return [];
    },
    prepend(): void {},
    get length(): number {
      return 1;
    },
    get firstRow(): Row {
      return row;
    },
    get middleRow(): Row {
      return row;
    },
    get lastRow(): Row {
      return row;
    },
  };
}


/** Same standalone $nodes case, but with a caller-provided transparent Owner. */
export function createOwnedNodesComponentHarness() {
  const row = $store({ id: 1, value: 1 });

  const App = () => {
    const owner = createOwner(undefined, { identity: false });
    const nodes = $nodes(() => <RowItem row={row} />, undefined, owner);
    return (
      <table>
        <tbody>{nodes}</tbody>
      </table>
    );
  };

  return {
    App,
    updateOne(): void {
      row.value++;
    },
    updateAll(): void {
      row.value++;
    },
    reverse(): void {},
    append(): void {},
    removeFirst(): Row[] {
      return [];
    },
    removeLast(): Row[] {
      return [];
    },
    prepend(): void {},
    get length(): number {
      return 1;
    },
    get firstRow(): Row {
      return row;
    },
    get middleRow(): Row {
      return row;
    },
    get lastRow(): Row {
      return row;
    },
  };
}


/** A direct component whose prop getter unwraps a reactive item cell. */
export function createStateCellComponentHarness() {
  const row = $store({ id: 1, value: 1 });
  const item = createStateValue(row);

  const App = () => (
    <table>
      <tbody>
        <RowItem row={item.value} />
      </tbody>
    </table>
  );

  return {
    App,
    updateOne(): void {
      row.value++;
    },
    updateAll(): void {
      row.value++;
    },
    reverse(): void {},
    append(): void {},
    removeFirst(): Row[] {
      return [];
    },
    removeLast(): Row[] {
      return [];
    },
    prepend(): void {},
    get length(): number {
      return 1;
    },
    get firstRow(): Row {
      return row;
    },
    get middleRow(): Row {
      return row;
    },
    get lastRow(): Row {
      return row;
    },
  };
}
