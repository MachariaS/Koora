import type { ReportCommentary, ReportSection } from '@koora/agent';
import type { ReportData, ReportFigure, WorkforceReport } from '@koora/analytics';
import { HeadcountTrendChart } from '@/components/analytics/HeadcountTrendChart';
import { HiresVsAttritionChart } from '@/components/analytics/HiresVsAttritionChart';
import { filterValueLabel } from '@/lib/widgets/query';
import { DEFAULT_DATE_PREFS, formatDate, type DatePrefs } from '@/lib/dates';
import { HiringSections } from './HiringSections';
import { Figure, Note, Section } from './parts';

const number = (n: number) => n.toLocaleString('en-US');

function show(value: number | null, format: ReportFigure['format']): string {
  if (value === null) return '—';
  if (format === 'percent') return `${number(value)}%`;
  return format === 'days' ? `${number(value)} ${value === 1 ? 'day' : 'days'}` : number(value);
}

/**
 * "Up 3 from 42 in October 2026", or "Down 1 from 7 a week earlier" for a figure
 * that describes a moment. Plain words, no colour: more leavers is not good news.
 */
export function changeText(figure: Pick<ReportFigure, 'value' | 'previous' | 'format' | 'moment'>, previousLabel: string): string {
  const { value, previous, format, moment } = figure;
  const then = moment ? 'a week earlier' : `in ${previousLabel}`;
  if (previous === null) return moment ? 'Nothing kept from a week earlier' : `Nothing to compare ${then}`;
  if (value === null) return `${show(previous, format)} ${then}`;
  const diff = Math.round((value - previous) * 10) / 10;
  if (diff === 0) return `Same as ${moment ? then : previousLabel}`;
  const by = format === 'percent' ? `${number(Math.abs(diff))} points` : number(Math.abs(diff));
  return `${diff > 0 ? 'Up' : 'Down'} ${by} from ${show(previous, format)} ${then}`;
}

function Mix({ title, rows, total }: { title: string; rows: Array<{ label: string; count: number }>; total: number }) {
  return (
    <Section title={title} note="Headcount at the end of the period">
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No one in post at the end of the period.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="sr-only">
            <tr><th>{title}</th><th>Share</th><th>People</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const share = total ? (r.count / total) * 100 : 0;
              return (
                <tr key={r.label}>
                  <td className="max-w-[160px] truncate py-1 pr-3 text-neutral-300" title={r.label}>{filterValueLabel(r.label)}</td>
                  <td className="w-1/2 py-1">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-800" aria-hidden="true">
                        <div className="h-full rounded-full bg-teal-600" style={{ width: `${share}%` }} />
                      </div>
                      <span className="w-10 text-right text-xs tabular-nums text-neutral-500">{share > 0 && share < 1 ? '<1' : Math.round(share)}%</span>
                    </div>
                  </td>
                  <td className="py-1 pl-3 text-right tabular-nums text-neutral-200">{number(r.count)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

const CELL = 'px-3 py-2 text-right tabular-nums';

/** The body of a monthly or quarterly report: trend, departments and mix. */
function WorkforceSections({ report, commentary, hidden, frozen }: { report: WorkforceReport; commentary?: ReportCommentary; hidden: ReportSection[]; frozen: boolean }) {
  const periods = report.cadence === 'month' ? 'months' : 'quarters';
  return (
    <>
      {!hidden.includes('trend') && (
        <>
          <Note text={commentary?.notes.trend} />
          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Headcount" note={`At the end of each of the last ${report.trend.length} ${periods}`}>
              <div className="h-60"><HeadcountTrendChart data={report.trend.map((t) => ({ month: t.label, count: t.headcount }))} animate={false} /></div>
            </Section>
            <Section title="Hires and leavers" note={`In each of the last ${report.trend.length} ${periods}`}>
              <div className="h-60"><HiresVsAttritionChart data={report.trend.map((t) => ({ month: t.label, hires: t.hires, departures: t.leavers }))} leaversLabel="Leavers" animate={false} /></div>
            </Section>
          </div>
        </>
      )}

      {!hidden.includes('departments') && (
        <>
          <Note text={commentary?.notes.departments} />
          <Section title="By department" note={`By the department each person ${frozen ? 'was in when this was prepared' : 'is in now'}. Moves between departments are not recorded.`}>
            {report.departments.length === 0 ? (
              <p className="text-sm text-neutral-500">No one was employed in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-800 text-xs text-neutral-500">
                      <th className="py-2 pr-3 text-left font-medium">Department</th>
                      {['Opening', 'Hires', 'Leavers', 'Closing', 'Attrition'].map((h) => <th key={h} className="px-3 py-2 text-right font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {report.departments.map((d) => (
                      <tr key={d.department}>
                        <td className="py-2 pr-3 text-neutral-200">{d.department}</td>
                        <td className={`${CELL} text-neutral-400`}>{number(d.opening)}</td>
                        <td className={`${CELL} text-neutral-400`}>{number(d.hires)}</td>
                        <td className={`${CELL} text-neutral-400`}>{number(d.leavers)}</td>
                        <td className={`${CELL} font-medium text-neutral-100`}>{number(d.closing)}</td>
                        <td className={`${CELL} text-neutral-400`}>{show(d.attrition, 'percent')}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-neutral-700 font-medium text-neutral-100">
                      <td className="py-2 pr-3">Total</td>
                      <td className={CELL}>{number(report.opening)}</td>
                      <td className={CELL}>{number(report.departments.reduce((n, d) => n + d.hires, 0))}</td>
                      <td className={CELL}>{number(report.departments.reduce((n, d) => n + d.leavers, 0))}</td>
                      <td className={CELL}>{number(report.closing)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Section>
        </>
      )}

      {!hidden.includes('mix') && (
        <>
          <Note text={commentary?.notes.mix} />
          <div className="grid gap-4 md:grid-cols-2">
            <Mix title="Location" rows={report.mix.location} total={report.closing} />
            <Mix title="Employment type" rows={report.mix.employmentType} total={report.closing} />
          </div>
        </>
      )}
    </>
  );
}

/**
 * One built report: figures, its own sections, and how each number is worked
 * out. A prepared report (D4) adds its commentary, leaves out hidden sections,
 * and says when its figures were frozen.
 */
export function ReportView({ report, commentary, hidden = [], frozenAt, datePrefs = DEFAULT_DATE_PREFS }: { report: ReportData; commentary?: ReportCommentary; hidden?: ReportSection[]; frozenAt?: Date; datePrefs?: DatePrefs }) {
  // A report's own dates already follow the organisation's clock, written in
  // the server's time zone, so they are read back in that one.
  const day = (d: Date) => formatDate(d, { ...datePrefs, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, 'long');
  const before = report.key === 'weekly-hiring' ? 'the week before' : report.previousLabel;
  const positions = (roles: number | null, all: number | null | undefined) => (all != null && all !== roles ? `${number(all)} positions` : undefined);
  return (
    <div className="space-y-4">
      {report.inProgress && (
        <p role="status" className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
          {report.period.label} has not ended. These figures run to {day(report.asOf)}, so compare them with the full {before.replace(/^the /, '')} with care.
        </p>
      )}

      {commentary?.summary.trim() && (
        <Section title="Summary"><p className="whitespace-pre-line text-sm leading-relaxed text-neutral-200">{commentary.summary}</p></Section>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {report.figures.map((f) => (
          <Figure
            key={f.key}
            label={f.label}
            value={show(f.value, f.format)}
            unit={report.key === 'weekly-hiring' && f.key === 'openRoles' ? positions(f.value, report.hiring.openPositions) : undefined}
            change={changeText(f, before)}
          />
        ))}
        {report.key !== 'weekly-hiring' && (
          <Figure
            label={frozenAt ? 'Open roles' : 'Open roles today'}
            value={number(report.openRoles)}
            unit={positions(report.openRoles, report.openPositions)}
            change={frozenAt ? `On ${formatDate(frozenAt, datePrefs, 'long')}` : 'As of now, not the end of the period'}
          />
        )}
      </div>

      {report.key === 'weekly-hiring' ? (
        <HiringSections report={report} commentary={commentary} hidden={hidden} day={day} />
      ) : (
        <WorkforceSections report={report} commentary={commentary} hidden={hidden} frozen={Boolean(frozenAt)} />
      )}

      <Section title="How these numbers are worked out">
        {report.notes.length > 0 && (
          <ul className="mb-4 space-y-1 text-sm text-amber-200">
            {report.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
        <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
          {report.figures.map((f) => (
            <div key={f.key}>
              <dt className="text-xs font-medium text-neutral-300">{f.label}</dt>
              <dd className="mt-0.5 text-xs leading-relaxed text-neutral-500">{f.formula}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}
