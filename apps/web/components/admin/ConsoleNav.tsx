'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SignOutButton } from '@clerk/nextjs';

const LINKS = [
  { href: '/admin/support', label: 'Support' },
  { href: '/admin/organisations', label: 'Organisations' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/activation', label: 'Activation' },
  { href: '/admin/health', label: 'System health' },
  { href: '/admin/announcements', label: 'Announcements' },
  { href: '/admin/log', label: 'Console log' },
];

/** The console's top bar (O5). */
export function ConsoleNav({ name, role }: { name: string; role: string }) {
  const pathname = usePathname();
  // On the admin host the browser shows paths without /admin.
  const current = pathname.startsWith('/admin') ? pathname : `/admin${pathname === '/' ? '' : pathname}`;
  return (
    <header className="border-b border-neutral-800 bg-neutral-950/80">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
        <Link href="/admin/organisations" className="text-sm font-semibold text-white">
          Koora <span className="text-amber-300">Console</span>
        </Link>
        <nav className="flex flex-wrap gap-1">
          {LINKS.map((l) => {
            const active = current === l.href || current.startsWith(`${l.href}/`);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`rounded-lg px-3 py-1.5 text-sm ${active ? 'bg-neutral-800 text-white' : 'text-neutral-400 hover:text-neutral-200'}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-neutral-500">
          <span>
            {name} · {role === 'SUPER_ADMIN' ? 'Super admin' : 'Support'}
          </span>
          <SignOutButton>
            <button className="rounded-lg border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:border-neutral-600">Sign out</button>
          </SignOutButton>
        </div>
      </div>
    </header>
  );
}
