'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { sessionFetch } from '@/lib/sessionFetch';
import type { SetupStep, SetupView } from '@/lib/setup';

const CHECK_AGAIN_MS = 6000;
/** About ten minutes. After that it asks only when the person comes back to the tab. */
const MOST_CHECKS = 100;

interface Props {
  initial: SetupView;
  layoutId: string | null;
  /** Goes up each time the dashboard's cards are saved: a new card can be the one a step was waiting for. */
  saves: number;
}

/**
 * The setup checklist (F6), for Owners and Admins until every step is done or
 * they hide it. Steps tick themselves off: it asks again while Koora is reading
 * something, and when the person comes back to this browser tab.
 */
export function SetupChecklist({ initial, layoutId, saves }: Props) {
  const headingId = useId();
  const [setup, setSetup] = useState<SetupView | null>(initial);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setSetup(initial), [initial]);

  // Cards drawn before the data came in still show nothing, so this dashboard only counts as seen once it is opened again.
  const drawnWithData = initial.steps.some((s) => s.key === 'columns' && s.done);
  const check = useCallback(async () => {
    try {
      const res = await sessionFetch(drawnWithData ? `/api/setup?layout=${encodeURIComponent(layoutId ?? '')}` : '/api/setup');
      if (res.ok) setSetup(((await res.json()) as { setup: SetupView | null }).setup);
    } catch {
      // What is on screen stays until the next try.
    }
  }, [drawnWithData, layoutId]);

  const working = Boolean(setup?.working);
  useEffect(() => {
    if (!working) return;
    let checks = 0;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void check();
      if (++checks >= MOST_CHECKS) clearInterval(timer);
    }, CHECK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [working, check]);

  const finished = setup === null;
  useEffect(() => {
    if (finished) return;
    const onReturn = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [finished, check]);

  const savesSeen = useRef(saves);
  const numbersSeen = setup?.steps.some((s) => s.key === 'numbers' && s.done) ?? true;
  useEffect(() => {
    if (savesSeen.current === saves) return;
    savesSeen.current = saves;
    if (!numbersSeen) void check();
  }, [saves, numbersSeen, check]);

  async function hide(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await sessionFetch('/api/setup', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: next }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error);
      setHidden(next);
    } catch (err) {
      setError((err instanceof Error && err.message) || 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const problem = error && (
    <p role="alert" className="text-xs text-red-400">
      {error}
    </p>
  );

  if (hidden) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-sm text-neutral-300">
        <span>Setup checklist hidden. You can bring it back from the Help page.</span>
        {problem}
        <button onClick={() => void hide(false)} disabled={busy} className="text-xs font-semibold text-teal-400 hover:text-teal-300 disabled:opacity-50">
          Undo
        </button>
      </div>
    );
  }
  if (!setup) return null;

  const current = setup.steps.find((s) => !s.done)?.key;
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-sm font-semibold text-white">
          Set up Koora{' '}
          <span className="ml-1 text-xs font-normal text-neutral-400">
            {setup.steps.filter((s) => s.done).length} of {setup.steps.length} done
          </span>
        </h2>
        <button onClick={() => void hide(true)} disabled={busy} className="-my-1 px-1 py-1 text-xs text-neutral-400 hover:text-neutral-200 disabled:opacity-50">
          Hide<span className="sr-only"> the setup checklist</span>
        </button>
      </div>
      {problem}
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {setup.steps.map((step, i) => (
          <Step key={step.key} step={step} position={i + 1} current={step.key === current} />
        ))}
      </ol>
    </section>
  );
}

function Step({ step, position, current }: { step: SetupStep; position: number; current: boolean }) {
  const { done, note, link, problem } = step;
  const linkClass = current
    ? 'mt-2.5 inline-flex rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-500'
    : 'mt-1.5 inline-flex text-xs font-semibold text-teal-400 hover:text-teal-300';
  return (
    <li aria-current={current ? 'step' : undefined} className={`rounded-xl border p-3 ${current ? 'border-teal-500/40 bg-teal-500/5' : 'border-neutral-800'}`}>
      <p className={`flex items-center gap-2 text-sm font-medium ${done ? 'text-neutral-400' : 'text-white'}`}>
        <span
          aria-hidden="true"
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${done ? 'bg-teal-500 text-neutral-950' : current ? 'border border-teal-500/60 text-teal-300' : 'border border-neutral-700 text-neutral-400'}`}
        >
          {done ? '✓' : position}
        </span>
        {step.title}
        {done && <span className="sr-only">: done</span>}
      </p>
      {/* On a phone only the step to do now is spelled out, so the cards are not pushed far down. */}
      {note && <p className={`mt-1.5 break-words text-xs leading-relaxed text-neutral-400 ${current ? '' : 'max-sm:hidden'}`}>{note}</p>}
      {link &&
        (step.key === 'numbers' ? (
          // A full page load, so the cards already on screen are drawn again with the new data.
          <a href={link.href} className={linkClass}>
            {link.label}
          </a>
        ) : (
          <Link href={link.href} className={linkClass}>
            {link.label}
          </Link>
        ))}
      {problem && (
        <p className="mt-1.5 break-words text-xs leading-relaxed text-amber-300">
          {problem.text}{' '}
          <Link href={problem.link.href} className="whitespace-nowrap font-semibold underline underline-offset-2 hover:text-amber-200">
            {problem.link.label}
          </Link>
        </p>
      )}
    </li>
  );
}
