'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useUser } from '@clerk/nextjs';

const links = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/data-sources', label: 'Data Sources' },
  { href: '/imports', label: 'Imports' },
  { href: '/profile', label: 'Account' },
];

function getInitials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

export function Nav() {
  const pathname = usePathname();
  const { user, isLoaded } = useUser();

  const initials = useMemo(() => {
    if (!isLoaded || !user) return '?';
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
    return name ? getInitials(name) : getInitials(user.emailAddresses[0]?.emailAddress ?? '?');
  }, [user, isLoaded]);

  const avatarUrl = user?.imageUrl ?? null;

  return (
    <nav className="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-1.5">
        {links.map((link) => {
          const isActive = pathname === link.href || pathname.startsWith(link.href + '/');
          return (
            <Link
              key={link.href}
              href={link.href}
              className={[
                'rounded-full border px-4 py-2 text-sm font-medium transition',
                isActive
                  ? 'border-teal-600/50 bg-teal-500/10 text-teal-400'
                  : 'border-neutral-800 bg-neutral-900 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200',
              ].join(' ')}
            >
              {link.label}
            </Link>
          );
        })}
      </div>

      <Link
        href="/profile"
        aria-label="Open account settings"
        className="group inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-neutral-700 bg-neutral-800 transition hover:border-teal-600/50"
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="Profile avatar" className="h-full w-full object-cover" />
        ) : (
          <span className="text-xs font-semibold text-neutral-300 group-hover:text-white">
            {initials}
          </span>
        )}
      </Link>
    </nav>
  );
}
