import { batch, $store } from "@vynn/reactivity";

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
    appendRows(items: Row[]): void {
      rows.push(...items);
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

/**
 * Creates the default positional component-list workload. Rows keep the
 * lifecycle at their array index, matching Solid's Index primitive.
 */
export function createPositionalRendererHarness(rowCount: number) {
  let rows: Row[] = [];
  let nextId = rowCount + 1;

  const App = () => {
    rows = $store(createRows(rowCount));
    nextId = rowCount + 1;

    return (
      <table>
        <tbody>
          {rows.map((row) => (
            <tr>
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
    appendRows(items: Row[]): void {
      rows.push(...items);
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

