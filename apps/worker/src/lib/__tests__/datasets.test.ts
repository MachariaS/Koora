import { describe, expect, it } from 'vitest';
import { datasetKeyFor, datasetNameFor, inferGrain, isDatasetKey, parsePeriod, periodLabel } from '@koora/db';
import { draftDataset, looksLikePeople, readPeriod } from '../datasetSuggestions';

const utc = (s: string) => new Date(`${s}T00:00:00Z`);

describe('dataset keys and names', () => {
  it('makes safe ds_ keys', () => {
    expect(datasetKeyFor('Clinic Visits.csv')).toBe('ds_clinic_visits');
    expect(datasetKeyFor('2026 sales')).toBe('ds_d_2026_sales');
    expect(datasetKeyFor('!!!')).toBe('ds_dataset');
    expect(isDatasetKey(datasetKeyFor('x'.repeat(200)))).toBe(true);
    expect(isDatasetKey('employee')).toBe(false);
  });

  it('names a dataset from its file', () => {
    expect(datasetNameFor('clinic_visits-2026.csv')).toBe('Clinic visits 2026');
    expect(datasetNameFor('.csv')).toBe('Dataset');
  });
});

describe('periods', () => {
  it('reads the common period spellings as UTC', () => {
    expect(parsePeriod('2026-03')).toEqual(utc('2026-03-01'));
    expect(parsePeriod('2026/03')).toEqual(utc('2026-03-01'));
    expect(parsePeriod('2026-Q2')).toEqual(utc('2026-04-01'));
    expect(parsePeriod('Q3 2026')).toEqual(utc('2026-07-01'));
    expect(parsePeriod('Jan 2026')).toEqual(utc('2026-01-01'));
    expect(parsePeriod('2026-03-15')).toEqual(utc('2026-03-15'));
    expect(parsePeriod('clinic A')).toBeNull();
    expect(parsePeriod('')).toBeNull();
  });

  it('reads xlsx day serials', () => {
    expect(readPeriod(45658)).toEqual(utc('2025-01-01'));
    expect(readPeriod('45658')).toEqual(utc('2025-01-01'));
    expect(readPeriod(12)).toBeNull();
  });

  it('labels a date by grain', () => {
    const d = utc('2026-05-14'); // a Thursday
    expect(periodLabel(d, 'day')).toBe('2026-05-14');
    expect(periodLabel(d, 'week')).toBe('2026-05-11');
    expect(periodLabel(d, 'month')).toBe('2026-05');
    expect(periodLabel(d, 'quarter')).toBe('2026-Q2');
    expect(periodLabel(d, 'year')).toBe('2026');
  });

  it('infers the grain from the dates', () => {
    expect(inferGrain(['2026-01-01', '2026-02-01', '2026-03-01'].map(utc))).toBe('month');
    expect(inferGrain(['2026-01-01', '2026-04-01', '2026-07-01'].map(utc))).toBe('quarter');
    expect(inferGrain(['2025-01-01', '2026-01-01'].map(utc))).toBe('year');
    expect(inferGrain(['2026-05-04', '2026-05-11', '2026-05-25'].map(utc))).toBe('week');
    expect(inferGrain(['2026-05-04', '2026-05-05'].map(utc))).toBe('day');
    expect(inferGrain([])).toBe('month');
  });
});

describe('dataset drafts', () => {
  const rows = [
    { Month: '2026-01', Clinic: 'Westlands', Visits: '120', Diagnosis: 'flu' },
    { Month: '2026-02', Clinic: 'Karen', Visits: '95', Diagnosis: 'flu' },
    { Month: '2026-02', Clinic: 'Westlands', Visits: '130', Diagnosis: 'cold' },
  ];

  it('picks types, a time column and a grain from rules alone', () => {
    const draft = draftDataset('clinic_visits.csv', ['Month', 'Clinic', 'Visits', 'Diagnosis'], rows);
    expect(draft).toMatchObject({ name: 'Clinic visits', timeColumn: 'Month', grain: 'month', aiSuggested: false });
    const byField = Object.fromEntries(draft.columns.map((c) => [c.sourceField, c]));
    expect(byField.Month).toMatchObject({ key: 'month', type: 'date' });
    expect(byField.Visits).toMatchObject({ key: 'visits', type: 'number' });
    expect(byField.Clinic?.type).toMatch(/enum|string/);
    // Health data is flagged and never imported.
    expect(byField.Diagnosis?.sensitiveCategory).toBe('health');
  });

  it('proposes shared dimensions, one column each, never for health data (F3.3)', () => {
    const draft = draftDataset('clinic_visits.csv', ['Month', 'Clinic', 'Branch', 'Visits', 'Diagnosis'], rows.map((r) => ({ ...r, Branch: r.Clinic })));
    const dims = Object.fromEntries(draft.columns.map((c) => [c.sourceField, c.dimension]));
    expect(dims).toEqual({ Month: 'month', Clinic: 'location', Branch: null, Visits: null, Diagnosis: null });
  });

  it('treats xlsx serials in a time-named column as dates', () => {
    const draft = draftDataset('x.xlsx', ['Date', 'Sales'], [{ Date: 45658, Sales: 3 }, { Date: 45689, Sales: 4 }]);
    expect(draft.columns[0]).toMatchObject({ type: 'date' });
    expect(draft.timeColumn).toBe('Date');
  });

  it('guesses types past clean-up problems and proposes a rule for each (D3.4)', () => {
    const messy = [
      { Clinic: 'Karen', Fees: 'KES 1,200', Note: 'N/A', Diagnosis: 'N/A' },
      { Clinic: 'karen', Fees: 'N/A', Note: 'a', Diagnosis: 'flu' },
      { Clinic: 'Westlands', Fees: '900', Note: 'b', Diagnosis: 'flu' },
      { Clinic: 'Karen', Fees: '800', Note: 'c', Diagnosis: 'flu' },
      { Clinic: 'Total', Fees: '2,900', Note: '', Diagnosis: '' },
    ];
    const draft = draftDataset('fees.csv', ['Clinic', 'Fees', 'Note', 'Diagnosis'], messy);
    const [clinic, fees, note, diagnosis] = draft.columns;
    expect(clinic).toMatchObject({ type: 'enum', cleanup: { merge: { count: 1, examples: ['karen → Karen'] } } });
    expect(fees).toMatchObject({ type: 'number', cleanup: { numbers: { count: 1 }, blanks: { count: 1 } } });
    expect(note?.cleanup).toEqual({ blanks: { count: 1, examples: ['N/A'] } });
    // Health data is not looked into.
    expect(diagnosis?.cleanup).toBeUndefined();
    expect(draft.rowCleanup).toEqual({ totals: { count: 1, examples: ['Total'] } });
  });

  it('dedupes column keys', () => {
    const draft = draftDataset('x.csv', ['Visits', 'visits'], []);
    expect(draft.columns.map((c) => c.key)).toEqual(['visits', 'visits_2']);
  });

  it('calls a file people only on a confident identity column', () => {
    const s = (canonicalField: string, confidence: number) => ({ sourceField: 'a', canonicalField, confidence }) as never;
    expect(looksLikePeople([s('email', 0.9)])).toBe(true);
    expect(looksLikePeople([s('email', 0.4)])).toBe(false);
    expect(looksLikePeople([s('department', 0.95)])).toBe(false);
    expect(looksLikePeople([s('externalId', 0.95)])).toBe(false);
  });
});
