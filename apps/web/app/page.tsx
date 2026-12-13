import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { SignInButton, SignUpButton } from '@clerk/nextjs';
import { auth } from '@clerk/nextjs/server';

export const metadata: Metadata = { alternates: { canonical: '/' } };

// ── Connectors ────────────────────────────────────────────────────────────────

const connectors = [
  { name: 'CSV Upload',     abbr: 'CSV', tile: 'bg-emerald-950 text-emerald-400 border-emerald-800' },
  { name: 'Greenhouse',     abbr: 'GH',  tile: 'bg-green-950  text-green-400  border-green-800'  },
  { name: 'Lever',          abbr: 'LV',  tile: 'bg-violet-950 text-violet-400 border-violet-800' },
  { name: 'BambooHR',       abbr: 'BH',  tile: 'bg-lime-950   text-lime-400   border-lime-800'   },
  { name: 'Google Sheets',  abbr: 'GS',  tile: 'bg-blue-950   text-blue-400   border-blue-800'   },
  { name: 'Airtable',       abbr: 'AT',  tile: 'bg-rose-950   text-rose-400   border-rose-800'   },
];

// ── Steps ─────────────────────────────────────────────────────────────────────

const steps = [
  {
    number: '01',
    title: 'Connect your data sources',
    description:
      'Link Greenhouse, BambooHR, Google Sheets, or upload a CSV. Koora handles ingestion — no engineering work required.',
    icon: (
      <svg viewBox="0 0 32 32" fill="none" className="h-7 w-7" aria-hidden="true">
        <ellipse cx="16" cy="9" rx="9" ry="4" stroke="#2dd4bf" strokeWidth="1.5" />
        <path d="M7 9v5c0 2.21 4.03 4 9 4s9-1.79 9-4V9" stroke="#2dd4bf" strokeWidth="1.5" />
        <path d="M7 14v5c0 2.21 4.03 4 9 4s9-1.79 9-4v-5" stroke="#2dd4bf" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    number: '02',
    title: 'Fields mapped automatically',
    description:
      'Koora reads your column headers and data shape, then maps them to a standard people-data schema. Override anything in one click.',
    icon: (
      <svg viewBox="0 0 32 32" fill="none" className="h-7 w-7" aria-hidden="true">
        <path d="M4 9h10M4 16h10M4 23h10" stroke="#2dd4bf" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M22 16h6M25 12l4 4-4 4" stroke="#2dd4bf" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="22" cy="9" r="2.5" stroke="#2dd4bf" strokeWidth="1.5" />
        <circle cx="22" cy="23" r="2.5" stroke="#2dd4bf" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    number: '03',
    title: 'Your analytics canvas, ready',
    description:
      'A fully customisable dashboard canvas loaded with people metrics. Add charts, filters, and cross-source views your leadership wants.',
    icon: (
      <svg viewBox="0 0 32 32" fill="none" className="h-7 w-7" aria-hidden="true">
        <rect x="4" y="4" width="10" height="10" rx="2" stroke="#2dd4bf" strokeWidth="1.5" />
        <rect x="18" y="4" width="10" height="10" rx="2" stroke="#2dd4bf" strokeWidth="1.5" />
        <rect x="4" y="18" width="10" height="10" rx="2" stroke="#2dd4bf" strokeWidth="1.5" />
        <rect x="18" y="18" width="10" height="10" rx="2" stroke="#2dd4bf" strokeWidth="1.5" />
      </svg>
    ),
  },
];

// ── Features ──────────────────────────────────────────────────────────────────

const features = [
  {
    title: 'Customisable dashboards',
    description:
      'Build the views your HR team and leadership actually need. Configure every chart, filter, and metric to match how you report — without touching code.',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" aria-hidden="true">
        <rect x="2" y="2" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="12" y="2" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="2" y="12" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="12" y="12" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    title: 'AI-assisted field mapping',
    description:
      'Drop any CSV or connect a new source. Koora reads your column headers and data patterns, then auto-maps fields to your schema — no manual work.',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" aria-hidden="true">
        <path
          d="M10 2l1.2 3.6L15 7l-3.8 1.2L10 12l-1.2-3.8L5 7l3.8-1.4L10 2z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M16 13l.6 1.8L18 15l-1.4.6L16 18l-.6-1.4L14 15l1.4-.6L16 13z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    title: 'Natural language queries',
    description:
      'Ask "How many engineers joined in Q2?" or "What\'s our 90-day attrition trend?" Koora translates plain English into the right query instantly.',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" aria-hidden="true">
        <path
          d="M17 13a2 2 0 01-2 2H6l-3 3V5a2 2 0 012-2h10a2 2 0 012 2v8z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M6 8h8M6 11h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
];

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function LandingPage() {
  const { userId } = await auth();

  return (
    <div className="min-h-screen bg-neutral-950 text-white antialiased">

      {/* ── Nav ──────────────────────────────────────────────────────────── */}
      <nav className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-neutral-950/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <Image src="/logo-dark.svg" alt="Koora" width={111} height={24} priority />
          <div className="flex items-center gap-3">
            {userId ? (
              <Link
                href="/dashboard"
                className="rounded-full bg-teal-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-teal-400"
              >
                Go to dashboard →
              </Link>
            ) : (
              <>
                <SignInButton mode="redirect" forceRedirectUrl="/dashboard">
                  <button className="hidden text-sm text-neutral-400 transition-colors hover:text-white sm:block">
                    Sign in
                  </button>
                </SignInButton>
                <SignUpButton mode="redirect" forceRedirectUrl="/dashboard">
                  <button className="rounded-full bg-teal-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-teal-400">
                    Get early access
                  </button>
                </SignUpButton>
              </>
            )}
          </div>
        </div>
      </nav>

      <main>

        {/* ── Hero ─────────────────────────────────────────────────────────── */}
        <section className="relative flex min-h-screen items-center pt-16">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(13,148,136,0.22) 0%, transparent 70%)',
            }}
          />
          {/* Subtle grid */}
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.03]"
            style={{
              backgroundImage:
                'linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)',
              backgroundSize: '64px 64px',
            }}
          />

          <div className="relative mx-auto max-w-5xl px-6 py-32 text-center">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-teal-500/25 bg-teal-500/8 px-4 py-1.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal-400" />
              <span className="text-xs font-medium uppercase tracking-widest text-teal-400">
                People analytics platform
              </span>
            </div>

            <h1 className="mx-auto max-w-4xl text-5xl font-bold leading-[1.08] tracking-tight sm:text-6xl lg:text-[4.5rem]">
              Your people data,
              <span className="block text-neutral-500"> finally organized.</span>
            </h1>

            <p className="mx-auto mt-8 max-w-2xl text-lg leading-relaxed text-neutral-400">
              Koora connects to every HR data source you use — from CSV uploads to Greenhouse to
              BambooHR — and turns scattered people data into the analytics canvas your HR team
              actually uses.
            </p>

            <div className="mt-10 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Link
                href="#early-access"
                className="rounded-full bg-teal-500 px-8 py-3 text-sm font-semibold text-white transition hover:bg-teal-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500"
              >
                Get early access
              </Link>
              <Link
                href="#how-it-works"
                className="flex items-center gap-2 rounded-full border border-white/10 px-8 py-3 text-sm font-medium text-neutral-300 transition hover:border-white/20 hover:text-white"
              >
                See how it works
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path
                    d="M2 7h10M7 2l5 5-5 5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </Link>
            </div>
          </div>
        </section>

        {/* ── How it works ─────────────────────────────────────────────────── */}
        <section id="how-it-works" className="border-t border-white/[0.06] py-32">
          <div className="mx-auto max-w-7xl px-6">
            <div className="mb-20 text-center">
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-teal-400">
                How it works
              </p>
              <h2 className="text-4xl font-bold tracking-tight">
                From data chaos to clarity in three steps
              </h2>
            </div>

            <div className="grid gap-1 md:grid-cols-3">
              {steps.map((step, i) => (
                <div
                  key={step.number}
                  className="relative flex flex-col items-center p-10 text-center"
                >
                  {/* Connecting line between steps */}
                  {i < steps.length - 1 && (
                    <div className="absolute right-0 top-[4.5rem] hidden h-px w-1/2 bg-gradient-to-r from-teal-500/20 to-transparent md:block" />
                  )}
                  {i > 0 && (
                    <div className="absolute left-0 top-[4.5rem] hidden h-px w-1/2 bg-gradient-to-l from-teal-500/20 to-transparent md:block" />
                  )}

                  <div className="relative mb-6 flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-2xl border border-white/[0.08] bg-neutral-900">
                    {step.icon}
                    <span className="absolute -top-2.5 -right-2.5 flex h-5 w-5 items-center justify-center rounded-full border border-teal-500/40 bg-neutral-950 text-[10px] font-bold text-teal-400">
                      {i + 1}
                    </span>
                  </div>

                  <h3 className="text-base font-semibold">{step.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-neutral-400">{step.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Connectors ───────────────────────────────────────────────────── */}
        <section className="border-t border-white/[0.06] py-32">
          <div className="mx-auto max-w-7xl px-6">
            <div className="mb-16 text-center">
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-teal-400">
                Integrations
              </p>
              <h2 className="text-4xl font-bold tracking-tight">
                Connects to the tools you already use
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-neutral-400">
                Koora plugs into your existing ATS, HRIS, and spreadsheets. No data migration, no
                rebuilding — just connect and go.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {connectors.map((c) => (
                <div
                  key={c.name}
                  className="flex flex-col items-center gap-3 rounded-2xl border border-white/[0.06] bg-neutral-900/60 p-6 transition hover:border-white/10 hover:bg-neutral-900"
                >
                  <div
                    className={`flex h-12 w-12 items-center justify-center rounded-xl border text-xs font-bold tracking-wide ${c.tile}`}
                  >
                    {c.abbr}
                  </div>
                  <span className="text-center text-xs font-medium text-neutral-300">{c.name}</span>
                </div>
              ))}
            </div>

            <p className="mt-8 text-center text-sm text-neutral-500">
              More connectors shipping soon — Workday, Rippling, HiBob, and more.
            </p>
          </div>
        </section>

        {/* ── Features ─────────────────────────────────────────────────────── */}
        <section className="border-t border-white/[0.06] py-32">
          <div className="mx-auto max-w-7xl px-6">
            <div className="mb-16 text-center">
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-teal-400">
                Platform
              </p>
              <h2 className="text-4xl font-bold tracking-tight">
                Built for the way HR teams work
              </h2>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              {features.map((feature) => (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-white/[0.06] bg-neutral-900/60 p-8 transition hover:border-white/10 hover:bg-neutral-900"
                >
                  <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-teal-500/20 bg-teal-500/10 text-teal-400">
                    {feature.icon}
                  </div>
                  <h3 className="text-base font-semibold">{feature.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-neutral-400">
                    {feature.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── CTA ──────────────────────────────────────────────────────────── */}
        <section
          id="early-access"
          className="border-t border-white/[0.06] py-32"
        >
          <div className="mx-auto max-w-2xl px-6 text-center">
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 opacity-30"
              style={{
                background:
                  'radial-gradient(circle 400px at 50% 50%, rgba(13,148,136,0.25), transparent)',
              }}
            />
            <h2 className="text-4xl font-bold tracking-tight">
              Ready to see your people data clearly?
            </h2>
            <p className="mx-auto mt-5 max-w-md text-neutral-400">
              Join the teams getting early access. We onboard a small cohort each month.
            </p>
            <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <input
                type="email"
                placeholder="you@company.com"
                aria-label="Work email"
                className="w-full rounded-full border border-white/10 bg-white/[0.04] px-5 py-3 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-teal-500/50 focus:bg-white/[0.06] sm:w-72"
              />
              <button
                type="button"
                className="w-full rounded-full bg-teal-500 px-7 py-3 text-sm font-semibold text-white transition hover:bg-teal-400 sm:w-auto"
              >
                Request access
              </button>
            </div>
            <p className="mt-4 text-xs text-neutral-600">
              No spam. No sales calls. Just early access when your slot is ready.
            </p>
          </div>
        </section>

      </main>

      {/* ── Footer ───────────────────────────────────────────────────────── */}
      <footer className="border-t border-white/[0.06] px-6 py-10">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div>
            <Image src="/logo-dark.svg" alt="Koora" width={83} height={18} />
            <p className="mt-1.5 text-xs text-neutral-600">
              People analytics for HR teams and leadership.
            </p>
          </div>
          <div className="flex items-center gap-5 text-xs">
            <Link href="/privacy" className="text-neutral-500 transition hover:text-white">
              Privacy
            </Link>
            <Link href="/terms" className="text-neutral-500 transition hover:text-white">
              Terms
            </Link>
            <p className="text-neutral-700">&copy; {new Date().getFullYear()} Koora</p>
          </div>
        </div>
      </footer>

    </div>
  );
}
