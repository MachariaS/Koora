import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminError, SUPPORT_DATA_KINDS, openSupportData, type SupportData, type SupportDataKind } from '@koora/agent';
import { consoleUser, formatDate, formatDateTime } from '@/lib/console';

const TH = 'px-3 py-2 text-left font-medium text-neutral-400';
const TD = 'px-3 py-2 align-top';

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-neutral-800">
      <table className="w-full text-sm">
        <thead className="border-b border-neutral-800">
          <tr>
            {head.map((h) => (
              <th key={h} className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-900">{children}</tbody>
      </table>
    </div>
  );
}

function attrText(attrs: Record<string, unknown>): string {
  return Object.entries(attrs)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

function DataView({ data }: { data: SupportData }) {
  if (data.kind === 'employees') {
    return (
      <>
        <p className="text-sm text-neutral-400">
          Showing {data.rows.length} of {data.total.toLocaleString('en-GB')}.{' '}
          {data.hiddenFields.length > 0 && `Hidden (restricted): ${data.hiddenFields.join(', ')}.`}
        </p>
        <Table head={['Name', 'Email', 'Department', 'Job title', 'Level', 'Status', 'Start', 'End', 'Location', 'Other fields']}>
          {data.rows.map((e) => (
            <tr key={e.id}>
              <td className={TD}>{e.fullName}</td>
              <td className={TD}>{e.email ?? '—'}</td>
              <td className={TD}>{e.department ?? '—'}</td>
              <td className={TD}>{e.jobTitle ?? '—'}</td>
              <td className={TD}>{e.level ?? '—'}</td>
              <td className={TD}>{e.status}</td>
              <td className={TD}>{formatDate(e.startDate)}</td>
              <td className={TD}>{formatDate(e.endDate)}</td>
              <td className={TD}>{e.location ?? '—'}</td>
              <td className={`${TD} text-xs text-neutral-400`}>{attrText(e.attributes) || '—'}</td>
            </tr>
          ))}
        </Table>
      </>
    );
  }
  if (data.kind === 'dashboards') {
    return (
      <Table head={['Dashboard', 'Widgets', 'Updated']}>
        {data.rows.map((d) => (
          <tr key={d.id}>
            <td className={TD}>
              {d.name}
              {d.isDefault && <span className="text-neutral-500"> · default</span>}
            </td>
            <td className={`${TD} text-neutral-400`}>{d.widgets.join(', ') || '—'}</td>
            <td className={TD}>{formatDateTime(d.updatedAt)}</td>
          </tr>
        ))}
      </Table>
    );
  }
  return (
    <Table head={['File', 'Source', 'Status', 'Rows', 'Failed', 'When']}>
      {data.rows.map((f) => (
        <tr key={f.id}>
          <td className={TD}>{f.fileName}</td>
          <td className={TD}>{f.source}</td>
          <td className={TD}>{f.status.toLowerCase()}</td>
          <td className={TD}>{f.rowsTotal ?? '—'}</td>
          <td className={TD}>{f.rowsFailed ?? '—'}</td>
          <td className={TD}>{formatDateTime(f.createdAt)}</td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * An organisation's records for Koora Support (O6). Only under a live grant;
 * without one the page is refused, and the refusal is logged in both logs.
 */
export default async function SupportDataPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await consoleUser();
  const { id } = await params;
  const { kind } = await searchParams;
  if (typeof kind !== 'string' || !(kind in SUPPORT_DATA_KINDS)) notFound();

  let data: SupportData | null = null;
  let refused: string | null = null;
  try {
    data = await openSupportData(staff, id, kind as SupportDataKind);
  } catch (err) {
    if (err instanceof AdminError && err.status === 404) notFound();
    if (err instanceof AdminError && err.status === 403) refused = err.message;
    else throw err;
  }

  return (
    <main className="space-y-4">
      <Link href={`/admin/organisations/${id}?why=support`} className="text-sm text-neutral-400 hover:text-neutral-200">
        ← Organisation
      </Link>
      <h1 className="text-2xl font-semibold text-white">{SUPPORT_DATA_KINDS[kind as SupportDataKind]}</h1>
      <nav className="flex gap-4 text-sm">
        {Object.entries(SUPPORT_DATA_KINDS).map(([k, label]) => (
          <Link key={k} href={`/admin/organisations/${id}/data?kind=${k}`} className={k === kind ? 'text-white' : 'text-teal-300 hover:underline'}>
            {label}
          </Link>
        ))}
      </nav>
      {refused ? (
        <p role="alert" className="rounded-xl border border-amber-800 bg-amber-950/40 p-4 text-sm text-amber-200">
          {refused} This attempt has been logged.
        </p>
      ) : (
        data && (
          <>
            <p className="text-xs text-neutral-500">This view is recorded in the organisation’s audit log with your name.</p>
            <DataView data={data} />
          </>
        )
      )}
    </main>
  );
}
