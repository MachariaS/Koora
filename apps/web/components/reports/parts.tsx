import type { ReactNode } from 'react';
import type { ReportAgency } from '@koora/agent';

// Pieces every report is made of.

export function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
      <h2 className="text-sm font-semibold text-neutral-100">{title}</h2>
      {note && <p className="mt-0.5 text-xs text-neutral-500">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Note({ text }: { text: string | undefined }) {
  return text?.trim() ? <p className="whitespace-pre-line px-1 text-sm leading-relaxed text-neutral-300">{text}</p> : null;
}

export function Figure({ label, value, unit, change }: { label: string; value: string; unit?: string; change: string }) {
  return (
    <div className="break-inside-avoid rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
      <p className="text-xs font-medium text-neutral-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-white">
        {value}
        {unit && <span className="ml-2 text-sm font-normal text-neutral-400">{unit}</span>}
      </p>
      <p className="mt-1 text-xs text-neutral-500">{change}</p>
    </div>
  );
}

/** Who prepared the report, when an agency manages the organisation (F4.2). */
export function PreparedBy({ agency }: { agency: ReportAgency | null | undefined }) {
  if (!agency) return null;
  return (
    <div className="mb-4 flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {agency.logoUrl && <img src={agency.logoUrl} alt="" className="h-9 max-w-[160px] rounded bg-white object-contain p-1" />}
      <p className="text-xs text-neutral-400">Prepared by {agency.name}</p>
    </div>
  );
}
