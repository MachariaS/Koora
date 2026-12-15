export type ThreadStatus = 'OPEN' | 'WAITING' | 'CLOSED';

/** How the organisation sees a thread's status (O7). */
export const STATUS_LABELS: Record<ThreadStatus, { label: string; className: string }> = {
  OPEN: { label: 'With Koora Support', className: 'border-teal-800 text-teal-200' },
  WAITING: { label: 'Waiting for you', className: 'border-amber-800 text-amber-200' },
  CLOSED: { label: 'Closed', className: 'border-neutral-700 text-neutral-400' },
};
