import type { ReportCommentary, ReportSection } from '@koora/agent';
import type { HiringReport } from '@koora/analytics';
import { Note, Section } from './parts';

const number = (n: number) => n.toLocaleString('en-US');
const or = (n: number | null) => (n === null ? '—' : number(n));
const HEAD = 'py-2 pl-4 text-right font-medium';
const CELL = 'py-2 pl-4 text-right tabular-nums text-neutral-400';
/** A column a phone has no room for: it goes under the title of the role there. */
const WIDE = 'hidden sm:table-cell';

/** The body of the weekly hiring report (F7): candidates at each stage, and the open roles. `day` writes a date of the report. */
export function HiringSections({ report, commentary, hidden, day }: { report: HiringReport; commentary?: ReportCommentary; hidden: ReportSection[]; day: (d: Date) => string }) {
  const { countedAt, comparedAt, stages, roles } = report.hiring;
  const most = Math.max(1, ...(stages ?? []).map((s) => s.count));
  const open = report.figures.find((f) => f.key === 'openRoles')?.value ?? 0;
  return (
    <>
      {stages && !hidden.includes('stages') && (
        <>
          <Note text={commentary?.notes.stages} />
          <Section title="Candidates by stage" note={`Active applications for open roles on ${day(countedAt)}${comparedAt ? `, next to ${day(comparedAt)}` : ''}`}>
            {stages.length === 0 ? (
              <p className="text-sm text-neutral-500">No candidates are active on the open roles.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-neutral-500">
                    <th className="pb-1 text-left font-medium">Stage</th>
                    <th aria-hidden="true" />
                    <th className="pb-1 pl-4 text-right font-medium">Active</th>
                    {comparedAt && <th className="pb-1 pl-4 text-right font-medium">A week earlier</th>}
                  </tr>
                </thead>
                <tbody>
                  {stages.map((s) => (
                    <tr key={s.stage}>
                      <td className="max-w-[140px] truncate py-1.5 pr-3 text-neutral-300 sm:max-w-[260px]" title={s.stage}>{s.stage}</td>
                      <td className="w-1/2 py-1.5" aria-hidden="true">
                        <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
                          <div className="h-full rounded-full bg-teal-600" style={{ width: `${(s.count / most) * 100}%` }} />
                        </div>
                      </td>
                      <td className="py-1.5 pl-4 text-right font-medium tabular-nums text-neutral-100">{number(s.count)}</td>
                      {comparedAt && <td className="py-1.5 pl-4 text-right tabular-nums text-neutral-500">{or(s.previous)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}

      {!hidden.includes('roles') && (
        <>
          <Note text={commentary?.notes.roles} />
          <Section title="Open roles" note={roles?.length ? `${open > roles.length ? `The first ${number(roles.length)} of ${number(open)}. ` : ''}Those with no active candidates come first, then the ones open longest.` : undefined}>
            {!roles ? (
              <p className="text-sm text-neutral-500">Koora keeps only the totals of past weeks, so the roles that were open are not listed.</p>
            ) : roles.length === 0 ? (
              <p className="text-sm text-neutral-500">No roles are open.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-800 text-xs text-neutral-500">
                      <th className="py-2 pr-3 text-left font-medium">Role</th>
                      <th className={`${WIDE} py-2 pr-3 text-left font-medium`}>Department</th>
                      <th className={`${WIDE} ${HEAD}`}>Positions</th>
                      <th className={HEAD}>Days open</th>
                      <th className={HEAD}>New<span className="hidden sm:inline"> applications</span></th>
                      <th className={HEAD}>Active<span className="hidden sm:inline"> candidates</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {roles.map((r, i) => (
                      // Two open roles may share a title and a department.
                      <tr key={i}>
                        <td className="py-2 pr-3 text-neutral-200">
                          {r.title}
                          <span className="block text-xs text-neutral-500 sm:hidden">{[r.department, r.positions > 1 && `${number(r.positions)} positions`].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className={`${WIDE} py-2 pr-3 text-neutral-400`}>{r.department ?? '—'}</td>
                        <td className={`${WIDE} ${CELL}`}>{number(r.positions)}</td>
                        <td className={CELL}>{or(r.daysOpen)}</td>
                        <td className={CELL}>{or(r.newApplications)}</td>
                        <td className={`${CELL} font-medium ${r.active === 0 ? '!text-amber-200' : '!text-neutral-100'}`}>{r.active === 0 ? 'None' : or(r.active)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
