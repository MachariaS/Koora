// What the metric engine does differently for performance, pay and leave
// datasets (F5). It marks the columns that say how one person is rated or
// paid, and adds the fields that need more than their own row: whether a
// review is from the latest period, whether a pay record is the one in force,
// and how far each one moved that person's pay. They then filter and measure
// like any other field, in a card, in the builder and for the AI.

import { comparePeriods, hasYear, personalColumns, purposeOf, type Dimension, type PurposedDataset, type RoleKey } from '@koora/db';
import { MIN_GROUP_SIZE } from './flow';
import { joinValue, type DatasetLinkLike, type JoinField } from './links';
import {
  customFieldKey,
  dimensionFieldFor,
  readValue,
  type DatasetLike,
  type FieldDefinitionLike,
  type MetricField,
  type MetricFieldRegistry,
  type MetricModel,
  type Row,
} from './metrics';

export interface DatasetAbout extends PurposedDataset {
  key: string;
}

/** The datasets that hold reviews, pay or leave, as confirmed or else as Koora reads their columns. */
export function purposesOf(datasets: Iterable<DatasetLike>, defs: readonly FieldDefinitionLike[]): DatasetAbout[] {
  return [...datasets].flatMap((ds) => {
    const found = purposeOf(ds, defs.filter((d) => d.entity === ds.key));
    return found ? [{ key: ds.key, ...found }] : [];
  });
}

/** What an AI that writes metrics must know about these datasets, one line for each. Empty when there are none. */
export function purposeHints(fields: MetricFieldRegistry): string {
  return Object.entries(fields)
    .filter(([, f]) => f.latest)
    .map(([key, f]) => {
      const what = f.label === 'Current pay' ? 'what people are paid today' : 'the latest ratings';
      return `- ${f.modelLabel ?? f.model}: for ${what}, add the filter ${key} equals Yes. Without it, every past record counts too.`;
    })
    .join('\n');
}

const columnKey = ({ key, roles }: DatasetAbout, role: RoleKey): string | undefined => {
  const column = roles.columns[role];
  return column && customFieldKey(key, column);
};

const isShare = (label: string) => /%|\bper ?cent|\bpct\b|\bratio\b/i.test(label);

/** Marks the stored fields. Done before formulas and links are built on them, so those carry the marks on. */
export function markPurposes(fields: MetricFieldRegistry, abouts: readonly DatasetAbout[], defs: readonly FieldDefinitionLike[]): void {
  for (const about of abouts) {
    const date = columnKey(about, 'date');
    fields[`${about.key}.count`]!.about = { person: columnKey(about, 'person')!, ...(date ? { date } : {}), ...(about.purpose === 'performance' ? { rows: 'reviews' } : {}) };
    const unit = [columnKey(about, 'currency'), columnKey(about, 'frequency')].filter((k): k is string => Boolean(k));
    for (const column of personalColumns(about.purpose, about.roles.columns, defs.filter((d) => d.entity === about.key))) {
      const field = fields[customFieldKey(about.key, column)]!;
      field.personal = about.purpose === 'pay' ? 'pay' : 'rating';
      if (unit.length && field.type === 'number' && !isShare(field.label)) field.unit = unit;
    }
    const period = columnKey(about, 'period');
    if (period) fields[period]!.periods = true;
  }
}

const timeOf = (row: Row, field: MetricField | undefined): number | null => {
  const v = field && readValue(row, field);
  return v instanceof Date ? v.getTime() : null;
};

const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Later date first; two on one day go by which was recorded last. */
const newestFirst = (date: MetricField | undefined) => (a: Row, b: Row) =>
  (timeOf(b, date) ?? 0) - (timeOf(a, date) ?? 0) || String(b.id).localeCompare(String(a.id));

const yesNo = (): Omit<MetricField, 'label' | 'model'> => ({
  column: null,
  type: 'enum',
  enumValues: ['Yes', 'No'],
  aggregations: [],
  groupable: false,
  filterable: true,
  latest: true,
});

/** The fields worked out from the whole dataset, and the department and location each person's own record gives. */
export function purposeFields(abouts: readonly DatasetAbout[], fields: MetricFieldRegistry, links: readonly DatasetLinkLike[]): MetricFieldRegistry {
  const out: MetricFieldRegistry = {};
  for (const about of abouts) {
    const model = about.key as MetricModel;
    const field = (role: RoleKey) => fields[columnKey(about, role) ?? ''];
    const reads = (...roles: RoleKey[]) => roles.flatMap((r) => columnKey(about, r) ?? []);
    const person = field('person')!;
    const personOf = (row: Row) => joinValue(row, person as unknown as JoinField);
    const modelLabel = fields[`${model}.count`]!.modelLabel;
    const base = { model, ...(modelLabel ? { modelLabel } : {}) };

    const link = links.find((l) => l.fromField === columnKey(about, 'person') && l.toField.startsWith('employee.'));
    const linked = (name: string) => `${model}.rel.${link?.id}.employee.${name}`;
    for (const dimension of ['department', 'location'] satisfies Dimension[]) {
      const key = linked(dimension);
      if (fields[key] && !dimensionFieldFor(model, dimension, fields)) out[key] = { ...fields[key], dimension };
    }

    const date = field('date');
    const latestKey = `${model}.worked.latest`;
    if (about.purpose === 'performance' && (field('period') || date)) {
      const [rating, period] = [field('rating')!, field('period')];
      const nameOf = (row: Row) => String((period && readValue(row, period)) ?? '').trim();
      out[latestKey] = {
        ...base,
        ...yesNo(),
        label: period ? 'Latest review period' : 'Latest review',
        calc: {
          formula: period
            ? `Yes for the newest ${period.label} in which at least ${MIN_GROUP_SIZE} people have a ${rating.label}`
            : `Yes for each person's newest ${date!.label} with a ${rating.label}`,
          reads: reads('person', 'rating', 'period', 'date'),
          run: (row) => row[latestKey] ?? null,
          prepare: (rows) => {
            const rated = rows.filter((r) => readValue(r, rating) !== null);
            if (!period) {
              const newest = firstOfEach([...rated].sort(newestFirst(date)), personOf);
              for (const row of rows) row[latestKey] = newest.has(row) ? 'Yes' : 'No';
              return { badge: 'Latest reviews', detail: 'Shows each person’s latest review, whatever the dashboard dates.' };
            }
            const named = new Map<string, { people: Set<string | null>; times: number[] }>();
            for (const row of rated) {
              const name = nameOf(row);
              if (!name) continue;
              const group = named.get(name) ?? { people: new Set(), times: [] };
              named.set(name, group);
              group.people.add(personOf(row));
              const time = timeOf(row, date);
              if (time !== null) group.times.push(time);
            }
            // A year in the name settles the order; without one, go by when most of its reviews took place.
            const names = [...named.keys()];
            const byDate = !names.every(hasYear) && names.every((n) => named.get(n)!.times.length > 0);
            names.sort((a, b) => (byDate ? middle(named.get(b)!.times) - middle(named.get(a)!.times) : 0) || comparePeriods(b, a));
            // A period that has only begun waits until enough people are in it.
            const latest = names.find((n) => named.get(n)!.people.size >= MIN_GROUP_SIZE) ?? names[0];
            for (const row of rows) row[latestKey] = latest !== undefined && nameOf(row) === latest ? 'Yes' : 'No';
            return latest === undefined ? null : { badge: latest, detail: `Shows the latest review period, ${latest}, whatever the dashboard dates.` };
          },
        },
      };
    }

    if (about.purpose === 'pay' && date) {
      const amount = field('amount')!;
      const endDate = fields[linked('endDate')];
      const unitOf = (row: Row) => (amount.unit ?? []).map((k) => String(readValue(row, fields[k]!) ?? '')).join('|');
      out[latestKey] = {
        ...base,
        ...yesNo(),
        label: 'Current pay',
        calc: {
          formula: `Yes for each person's newest ${date.label} up to today${endDate ? ', for people who have not left' : ''}`,
          reads: [...reads('person', 'amount', 'date'), ...(endDate ? [linked('endDate')] : [])],
          run: (row) => row[latestKey] ?? null,
          prepare: (rows) => {
            const now = Date.now();
            const inForce = rows.filter((r) => {
              const [from, left] = [timeOf(r, date), timeOf(r, endDate)];
              return readValue(r, amount) !== null && from !== null && from <= now && (left === null || left > now);
            });
            const newest = firstOfEach(inForce.sort(newestFirst(date)), personOf);
            for (const row of rows) row[latestKey] = newest.has(row) ? 'Yes' : 'No';
            return { detail: 'Shows what each person is paid today, whatever the dashboard dates.' };
          },
        },
      };

      const changeKey = `${model}.worked.change`;
      out[changeKey] = {
        ...base,
        label: 'Pay change (%)',
        column: null,
        type: 'number',
        format: 'percent',
        aggregations: ['average', 'min', 'max'],
        groupable: false,
        filterable: true,
        personal: 'pay',
        ...(amount.restricted ? { restricted: true } : {}),
        calc: {
          formula: `How far ${amount.label} moved from the same person's record before it, in the same currency. Empty where it did not move`,
          reads: reads('person', 'amount', 'date', 'currency', 'frequency'),
          run: (row) => row[changeKey] ?? null,
          prepare: (rows) => {
            const histories = new Map<string, Row[]>();
            for (const row of rows) {
              row[changeKey] = null;
              const who = personOf(row);
              if (who === null || readValue(row, amount) === null || timeOf(row, date) === null) continue;
              const key = JSON.stringify([who, unitOf(row)]);
              const history = histories.get(key);
              if (history) history.push(row);
              else histories.set(key, [row]);
            }
            for (const history of histories.values()) {
              history.sort(newestFirst(date)).forEach((row, i) => {
                const [now, before] = [readValue(row, amount) as number, history[i + 1] && (readValue(history[i + 1]!, amount) as number)];
                if (before !== undefined && before > 0 && now !== before) row[changeKey] = Math.round(((now - before) / before) * 1000) / 10;
              });
            }
            return null;
          },
        },
      };
    }
  }
  return out;
}

/** The first row of each person in a sorted list. A row that names nobody is left out. */
function firstOfEach(rows: readonly Row[], personOf: (row: Row) => string | null): Set<Row> {
  const seen = new Set<string>();
  return new Set(
    rows.filter((row) => {
      const who = personOf(row);
      return who !== null && !seen.has(who) && Boolean(seen.add(who));
    }),
  );
}
