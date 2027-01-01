// Ratings and pay are shown only for enough people (F5). A group under
// MIN_GROUP_SIZE people is hidden, and so is the next smallest when the total
// beside it would otherwise give the hidden one away. People are counted, not
// rows: fourteen reviews of two people are two people. Pure.

import { MIN_GROUP_SIZE } from './flow';

/** What a breakdown may not show. Rows and columns are named as `rowOf` and `columnOf` name them. */
export interface Hidden {
  /** Too few people altogether, so nothing can be shown. */
  all: boolean;
  rows: ReadonlySet<string>;
  columns: ReadonlySet<string>;
  /** `cellId(row, column)` of each pair. */
  cells: ReadonlySet<string>;
}

export const cellId = (row: string, column: string): string => JSON.stringify([row, column]);

type Crowd = [id: string, people: Set<string>];

/** Hides groups of this line, smallest first, until the hidden ones are enough people together. True when it hid any. */
function cover(line: readonly Crowd[], hidden: Set<string>): boolean {
  const together = new Set(line.flatMap(([id, people]) => (hidden.has(id) ? [...people] : [])));
  const shown = line.filter(([id]) => !hidden.has(id)).sort((a, b) => a[1].size - b[1].size || a[0].localeCompare(b[0]));
  let hid = false;
  while (together.size > 0 && together.size < MIN_GROUP_SIZE && shown.length) {
    const [id, people] = shown.shift()!;
    hidden.add(id);
    for (const who of people) together.add(who);
    hid = true;
  }
  return hid;
}

function hiddenIn(groups: ReadonlyMap<string, Set<string>>): Set<string> {
  const hidden = new Set([...groups].filter(([, people]) => people.size < MIN_GROUP_SIZE).map(([id]) => id));
  cover([...groups], hidden);
  return hidden;
}

/**
 * What to hide from a breakdown of these records. `rowOf` returns null for a
 * record no row can show; those count as hidden already, because the total
 * includes them.
 */
export function hideSmall<T>(
  records: readonly T[],
  who: (record: T) => string,
  rowOf?: (record: T) => string | null,
  columnOf?: (record: T) => string,
): Hidden {
  const rows = new Map<string, Set<string>>();
  const columns = new Map<string, Set<string>>();
  const cells = new Map<string, { row: string; column: string; people: Set<string> }>();
  const left = new Set<string>();
  const everyone = new Set<string>();
  const join = (groups: Map<string, Set<string>>, id: string, person: string) => groups.set(id, (groups.get(id) ?? new Set<string>()).add(person));

  for (const record of records) {
    const person = who(record);
    everyone.add(person);
    const row = rowOf ? rowOf(record) : undefined;
    if (row === null) {
      left.add(person);
      continue;
    }
    const column = columnOf?.(record);
    if (row !== undefined) join(rows, row, person);
    if (column !== undefined) join(columns, column, person);
    if (row === undefined || column === undefined) continue;
    const id = cellId(row, column);
    const cell = cells.get(id) ?? { row, column, people: new Set<string>() };
    cells.set(id, cell);
    cell.people.add(person);
  }

  const none: ReadonlySet<string> = new Set();
  if (everyone.size > 0 && everyone.size < MIN_GROUP_SIZE) return { all: true, rows: none, columns: none, cells: none };

  // No label can be this one, and it is under the smallest size or already out of sight.
  const LEFT = '\u0000';
  const hiddenRows = new Set([...rows].filter(([, people]) => people.size < MIN_GROUP_SIZE).map(([id]) => id));
  if (left.size) hiddenRows.add(LEFT);
  cover([...rows, ...(left.size ? [[LEFT, left] as Crowd] : [])], hiddenRows);
  hiddenRows.delete(LEFT);
  const hiddenColumns = hiddenIn(columns);

  const hiddenCells = new Set<string>();
  // A cell must not be what is left of a total that is shown, along its row or down its column.
  const lines = new Map<string, Crowd[]>();
  for (const [id, { row, column, people }] of cells) {
    if (people.size < MIN_GROUP_SIZE || hiddenRows.has(row) || hiddenColumns.has(column)) hiddenCells.add(id);
    for (const name of [hiddenRows.has(row) ? null : `row ${row}`, hiddenColumns.has(column) ? null : `column ${column}`]) {
      if (name !== null) (lines.get(name) ?? lines.set(name, []).get(name)!).push([id, people]);
    }
  }
  // Hiding a cell for its row can leave its column with too little hidden, so this goes round until nothing changes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const line of lines.values()) if (cover(line, hiddenCells)) changed = true;
  }

  return { all: false, rows: hiddenRows, columns: hiddenColumns, cells: hiddenCells };
}
