/** A bell, struck through when alerts are muted. */
export function BellIcon({ muted = false, className }: { muted?: boolean; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2a3.75 3.75 0 00-3.75 3.75c0 3.5-1.5 4.75-1.5 4.75h10.5s-1.5-1.25-1.5-4.75A3.75 3.75 0 008 2zM6.75 13.25a1.4 1.4 0 002.5 0" />
      {muted && <path d="M2.25 2.25l11.5 11.5" />}
    </svg>
  );
}
