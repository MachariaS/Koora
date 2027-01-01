import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@koora/db';
import {
  ACTIVATION_STAGES,
  ENTRY_REASONS,
  ROLE_LABELS,
  SIZE_BANDS,
  SUPPORT_DATA_KINDS,
  SUPPORT_SCOPES,
  activeSupportGrant,
  entryReasonSchema,
  entryReasonText,
  getOrganisationDetail,
  listAdminLog,
  recordOrganisationOpen,
} from '@koora/agent';
import {
  AddNoteForm,
  DeleteNoteButton,
  FlagToggle,
  RequestAccessForm,
  ResendInviteButton,
  SupportSyncButton,
} from '@/components/admin/ConsoleActions';
import { formatDuration, msToFirstDashboard } from '@/lib/activation';
import { consoleUser, formatDate, formatDateTime } from '@/lib/console';

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="rounded-2xl border border-neutral-800 p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">{title}</h2>
      {note && <p className="mt-1 text-xs text-neutral-500">{note}</p>}
      <div className="mt-3 text-sm text-neutral-200">{children}</div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-1">
      <dt className="w-40 shrink-0 text-neutral-500">{label}</dt>
      <dd className="min-w-0 break-words">{value || '—'}</dd>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-neutral-500">{children}</p>;

const INPUT = 'rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100';

/** Asked before the organisation opens (O8): the reason goes into the console log. */
function ReasonForm({ id, name, error }: { id: string; name: string; error?: string }) {
  return (
    <main className="mx-auto max-w-lg space-y-6 pt-8">
      <Link href="/admin/organisations" className="text-sm text-neutral-400 hover:text-neutral-200">
        ← Organisations
      </Link>
      <div>
        <h1 className="text-2xl font-semibold text-white">Why are you opening {name}?</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Your reason is recorded in the console log with your name and the time.
        </p>
      </div>
      <form method="get" action={`/admin/organisations/${id}`} className="space-y-3">
        <select name="why" required defaultValue="" className={`${INPUT} w-full`} aria-label="Reason">
          <option value="" disabled>
            Choose a reason
          </option>
          {Object.entries(ENTRY_REASONS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          name="detail"
          maxLength={300}
          placeholder="Ticket, error or a few words (needed for Something else)"
          className={`${INPUT} w-full`}
          aria-label="Details"
        />
        {error && <p className="text-sm text-amber-300">{error}</p>}
        <button className="rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500">Open</button>
      </form>
    </main>
  );
}

/**
 * One organisation in the console (O5): its profile, people, sources and
 * counts. No employee, candidate or dashboard content: that needs a support
 * grant from the organisation (O6), opened from the Support access section. Opening it needs a reason, which is logged (O8).
 */
export default async function OrganisationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await consoleUser();
  const { id } = await params;
  const query = await searchParams;
  const basic = await prisma.organisation.findUnique({ where: { id }, select: { name: true } });
  if (!basic) notFound();

  const asked = typeof query.why === 'string';
  const parsed = entryReasonSchema.safeParse({
    why: query.why,
    detail: typeof query.detail === 'string' && query.detail.trim() ? query.detail : undefined,
  });
  if (!parsed.success) {
    return <ReasonForm id={id} name={basic.name} error={asked ? parsed.error.issues[0]?.message : undefined} />;
  }
  const reason = entryReasonText(parsed.data);
  await recordOrganisationOpen(staff, id, reason);

  const [org, log, grant] = await Promise.all([
    getOrganisationDetail(id),
    listAdminLog({ organisationId: id }, 15),
    activeSupportGrant(id),
  ]);
  const canSync = grant?.scope === 'SETUP';
  if (!org) notFound();

  return (
    <main className="space-y-6">
      <header>
        <Link href="/admin/organisations" className="text-sm text-neutral-400 hover:text-neutral-200">
          ← Organisations
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-white">{org.name}</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Signed up {formatDate(org.createdAt)} · last active {formatDate(org.lastActiveAt)} · {org.plan} plan · ID{' '}
          <code className="text-neutral-300">{org.id}</code>
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          Opened for: {reason} ·{' '}
          <Link href={`/admin/organisations/${org.id}`} className="hover:text-neutral-300">
            change
          </Link>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="Support access"
          note="Employees, dashboards and files need a grant from the organisation. Every look is logged in both logs."
        >
          {grant ? (
            <>
              <p>
                <span className="text-teal-300">{SUPPORT_SCOPES[grant.scope].label}</span> until {formatDateTime(grant.expiresAt)}
                <span className="text-neutral-400">
                  {' '}
                  · given by {grant.grantedBy ?? 'a former member'} ·{' '}
                  {grant.includeRestricted ? 'restricted fields included' : 'restricted fields hidden'}
                </span>
              </p>
              {grant.note && <p className="mt-1 text-neutral-400">“{grant.note}”</p>}
              <ul className="mt-3 flex flex-wrap gap-3">
                {Object.entries(SUPPORT_DATA_KINDS).map(([kind, label]) => (
                  <li key={kind}>
                    <Link href={`/admin/organisations/${org.id}/data?kind=${kind}`} className="text-teal-300 hover:underline">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="mb-3 text-neutral-400">No access. Ask the organisation; an Owner or Admin approves in Settings → Security.</p>
              <RequestAccessForm organisationId={org.id} />
            </>
          )}
        </Section>

        <Section title="Profile">
          <dl>
            <Field label="Legal name" value={org.legalName} />
            <Field
              label="Website"
              value={
                org.website && (
                  <a href={org.website} target="_blank" rel="noreferrer noopener" className="text-teal-300 hover:underline">
                    {org.website}
                  </a>
                )
              }
            />
            <Field label="Sector" value={org.industry} />
            <Field label="Size" value={org.sizeBand && SIZE_BANDS[org.sizeBand]} />
            <Field label="Countries" value={org.countries.join(', ')} />
            <Field label="Locations" value={org.locations.join(', ')} />
            <Field label="Time zone" value={org.timezone} />
            <Field label="Currency" value={org.currency} />
            <Field
              label="Systems"
              value={
                org.systemsUsed &&
                Object.entries(org.systemsUsed)
                  .filter(([, v]) => v)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ')
              }
            />
            <Field label="Goals" value={org.goals.join(', ')} />
            <Field label="Managed by" value={org.managedBy} />
            <Field label="Clients" value={org.clients.join(', ')} />
            <Field label="Onboarding done" value={formatDate(org.onboardingCompletedAt)} />
          </dl>
        </Section>

        <Section title="Contacts">
          {org.contacts.length === 0 ? (
            <Empty>No contacts yet.</Empty>
          ) : (
            <ul className="space-y-2">
              {org.contacts.map((c) => (
                <li key={c.kind}>
                  <span className="text-neutral-500">{c.kind === 'PRIMARY' ? 'Primary' : 'Billing'}:</span> {c.name} ·{' '}
                  <a href={`mailto:${c.email}`} className="text-teal-300 hover:underline">
                    {c.email}
                  </a>
                  {c.phone && ` · ${c.phone}`}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Members">
          <ul className="space-y-1">
            {org.members.map((m) => (
              <li key={m.id} className="flex justify-between gap-3">
                <span>
                  {m.name ?? m.email}
                  {m.name && <span className="text-neutral-500"> · {m.email}</span>}
                </span>
                <span className="shrink-0 text-neutral-400">
                  {ROLE_LABELS[m.role]} · joined {formatDate(m.joinedAt)}
                </span>
              </li>
            ))}
          </ul>
          {org.invites.length > 0 && (
            <>
              <h3 className="mt-4 text-xs font-semibold uppercase text-neutral-500">Waiting invites</h3>
              <ul className="mt-1 space-y-1">
                {org.invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {i.email} <span className="text-neutral-500">· {ROLE_LABELS[i.role]}</span>
                    </span>
                    <span className="flex items-center gap-3 text-neutral-400">
                      {i.expired ? <span className="text-amber-300">expired {formatDate(i.expiresAt)}</span> : `until ${formatDate(i.expiresAt)}`}
                      <ResendInviteButton inviteId={i.id} />
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>

        <Section title="Activation">
          <ol className="space-y-1">
            {ACTIVATION_STAGES.map((s) => (
              <li key={s.step} className="flex justify-between">
                <span className={org.activation[s.step] ? '' : 'text-neutral-500'}>{s.label}</span>
                <span className="text-neutral-400">{formatDate(org.activation[s.step])}</span>
              </li>
            ))}
            <li className="flex justify-between border-t border-neutral-800 pt-1">
              <span>Sign-up to first dashboard</span>
              <span className="text-neutral-400">{formatDuration(msToFirstDashboard(org.activation))}</span>
            </li>
          </ol>
        </Section>

        <Section title="Sources and sync health">
          {org.sources.length === 0 ? (
            <Empty>No sources connected.</Empty>
          ) : (
            <ul className="space-y-2">
              {org.sources.map((s) => (
                <li key={s.id}>
                  <div className="flex justify-between gap-3">
                    <span>
                      {s.name} <span className="text-neutral-500">· {s.kind}</span>
                    </span>
                    <span className={s.status === 'ERROR' || s.syncFailureCount > 0 ? 'text-red-400' : 'text-neutral-400'}>
                      {s.status.toLowerCase()} · {s.syncFrequency.toLowerCase()} · last {formatDateTime(s.lastSyncedAt)}
                    </span>
                  </div>
                  {canSync && ['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(s.kind) && (
                    <div className="mt-1">
                      <SupportSyncButton organisationId={org.id} sourceId={s.id} />
                    </div>
                  )}
                  {s.lastSyncError && (
                    <p className="mt-0.5 text-xs text-red-300">
                      {s.syncFailureCount} failure{s.syncFailureCount === 1 ? '' : 's'} in a row: {s.lastSyncError}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Import errors" note="Counts only. The rows that failed stay with the organisation.">
          {org.importErrors.length === 0 ? (
            <Empty>No failed imports.</Empty>
          ) : (
            <ul className="space-y-1">
              {org.importErrors.map((i) => (
                <li key={i.id} className="flex justify-between gap-3">
                  <span>
                    {i.source} <span className="text-neutral-500">· {i.status.toLowerCase()}</span>
                  </span>
                  <span className="text-neutral-400">
                    {i.rowsFailed ?? '?'} of {i.rowsTotal ?? '?'} rows failed · {formatDateTime(i.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Usage" note="Counts only. Seeing the records needs a support grant from the organisation.">
          <dl>
            <Field label="Employees" value={org.counts.employees.toLocaleString('en-GB')} />
            <Field label="Open roles" value={org.counts.pipelineRoles.toLocaleString('en-GB')} />
            <Field label="Applications" value={org.counts.applications.toLocaleString('en-GB')} />
            <Field label="Dashboards" value={org.counts.dashboards.toLocaleString('en-GB')} />
            <Field label="Metrics" value={org.counts.metrics.toLocaleString('en-GB')} />
          </dl>
        </Section>

        <Section title="AI usage" note="Last 30 days. Token cost is not tracked yet.">
          <dl>
            <Field label="Agent proposals" value={String(org.ai.proposals30d)} />
            <Field label="Proposals applied" value={String(org.ai.applied30d)} />
            <Field label="Scheduled tasks" value={String(org.ai.scheduledTasks)} />
          </dl>
        </Section>

        <Section title="Feature flags" note="Changes take effect on the organisation’s next request.">
          <ul className="space-y-3">
            {org.flags.map((f) => (
              <li key={f.key} className="flex items-start justify-between gap-4">
                <span>
                  {f.label}
                  {f.isDefault && <span className="text-neutral-500"> · default</span>}
                  <span className="block text-xs text-neutral-500">{f.description}</span>
                </span>
                <FlagToggle organisationId={org.id} flagKey={f.key} enabled={f.enabled} label={f.label} />
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Internal notes" note="Only Koora staff see these.">
          <AddNoteForm organisationId={org.id} />
          <ul className="mt-4 space-y-3">
            {org.notes.map((n) => (
              <li key={n.id} className="border-t border-neutral-800 pt-3">
                <p className="whitespace-pre-wrap">{n.body}</p>
                <p className="mt-1 flex items-center gap-3 text-xs text-neutral-500">
                  {n.author ?? 'Former staff'} · {formatDateTime(n.createdAt)}
                  <DeleteNoteButton organisationId={org.id} noteId={n.id} />
                </p>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Staff activity" note="The latest console actions in this organisation, newest first.">
          {log.length === 0 ? (
            <Empty>Nothing yet.</Empty>
          ) : (
            <ul className="space-y-2">
              {log.map((e) => (
                <li key={e.id}>
                  <span className="text-neutral-300">{e.actor}</span> {e.label.toLowerCase()}
                  {e.target && <span className="text-neutral-400"> · {e.target}</span>}
                  {e.reason && <span className="text-neutral-400"> · {e.reason}</span>}
                  <span className="block text-xs text-neutral-500">{formatDateTime(e.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href={`/admin/log?organisationId=${org.id}`} className="mt-3 inline-block text-xs text-teal-300 hover:underline">
            Full log for this organisation
          </Link>
        </Section>
      </div>
    </main>
  );
}
