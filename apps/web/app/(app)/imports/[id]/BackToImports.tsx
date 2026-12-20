import Link from 'next/link';

export function BackToImports() {
  return (
    <Link href="/imports" className="block text-xs font-medium text-neutral-500 hover:text-neutral-200">
      ← All imports
    </Link>
  );
}
