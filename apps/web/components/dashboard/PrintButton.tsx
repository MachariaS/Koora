'use client';

/** Opens the browser's print dialog, where "Save as PDF" makes the PDF. Not printed itself. */
export function PrintButton({ label = 'Save as PDF' }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="flex h-[38px] items-center gap-1.5 rounded-xl bg-teal-600 px-3 text-xs font-semibold text-white transition hover:bg-teal-500 print:hidden"
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11" />
      </svg>
      {label}
    </button>
  );
}
