'use client';

import Image from 'next/image';
import { AlertBell } from '@/components/alerts/AlertBell';
import { HelpButton } from '@/components/help/HelpButton';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { SignOutButton, useUser } from '@clerk/nextjs';
import { OrganisationSwitcher } from '@/components/OrganisationSwitcher';

const links = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    icon: <path d="M2.5 2.5h4.5v5.5H2.5zM9 2.5h4.5v3.5H9zM9 8h4.5v5.5H9zM2.5 10h4.5v3.5H2.5z" />,
  },
  {
    href: '/reports',
    label: 'Reports',
    icon: <path d="M3.5 1.75h6l3 3v9.5h-9zM9.5 1.75v3h3M6 11.5V9.25M8 11.5V7.5M10 11.5V8.5" />,
  },
  {
    href: '/data-sources',
    label: 'Data Sources',
    icon: (
      <>
        <ellipse cx="8" cy="3.75" rx="5" ry="1.75" />
        <path d="M3 3.75v8.5c0 .97 2.24 1.75 5 1.75s5-.78 5-1.75v-8.5M3 8c0 .97 2.24 1.75 5 1.75S13 8.97 13 8" />
      </>
    ),
  },
  {
    href: '/imports',
    label: 'Imports',
    icon: <path d="M8 2v8M4.75 6.75L8 10l3.25-3.25M2.5 11v2.5h11V11" />,
  },
  {
    href: '/data-quality',
    label: 'Data Quality',
    icon: <path d="M8 1.75l5.25 2v4c0 3.1-2.2 5.4-5.25 6.5C4.95 13.15 2.75 10.85 2.75 7.75v-4zM5.75 8l1.6 1.6L10.5 6.5" />,
  },
  {
    href: '/settings',
    label: 'Settings',
    icon: (
      <>
        <circle cx="8" cy="8" r="2" />
        <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
      </>
    ),
  },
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
  const accountActive = pathname.startsWith('/profile');
  // Below 1120 px the links, organisation switcher and Sign out move into a menu (K11): any narrower and the last links are cut off.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const linkList = (stacked: boolean) =>
    links.map((link) => {
      const isActive = pathname === link.href || pathname.startsWith(link.href + '/');
      return (
        <Link
          key={link.href}
          href={link.href}
          aria-current={isActive ? 'page' : undefined}
          className={[
            'relative flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition',
            stacked ? 'w-full py-2.5' : '',
            isActive ? 'bg-neutral-900 text-white' : 'text-neutral-400 hover:bg-neutral-900/60 hover:text-neutral-200',
          ].join(' ')}
        >
          <svg
            className={`h-4 w-4 ${isActive ? 'text-teal-400' : 'text-neutral-500'} ${stacked ? '' : 'hidden min-[1290px]:block'}`}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {link.icon}
          </svg>
          {link.label}
        </Link>
      );
    });

  const signOut = (stacked: boolean) => (
    <SignOutButton redirectUrl="/sign-in">
      <button
        type="button"
        className={`shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-neutral-400 transition hover:bg-neutral-900/60 hover:text-neutral-200 ${stacked ? 'w-full text-left' : ''}`}
      >
        Sign out
      </button>
    </SignOutButton>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-neutral-800/70 bg-neutral-950/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 min-[1120px]:gap-4 min-[1120px]:px-6">
        <Link href="/" aria-label="Koora home" title="Koora home" className="shrink-0 transition-opacity hover:opacity-80">
          <Image src="/logo-dark.svg" alt="Koora" width={83} height={18} priority />
        </Link>

        <div className="hidden min-[1120px]:block">
          <OrganisationSwitcher />
        </div>

        <nav aria-label="Main" className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto min-[1120px]:flex">
          {linkList(false)}
        </nav>
        <div className="flex-1 min-[1120px]:hidden" />

        <div className="flex shrink-0 items-center gap-1">
          <AlertBell />
          <HelpButton />
        </div>

        <div className="hidden min-[1120px]:block">{signOut(false)}</div>

        <Link
          href="/profile"
          aria-label="Account settings"
          title="Account settings"
          className={[
            'group inline-flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border transition',
            accountActive ? 'border-teal-500/60' : 'border-neutral-700 hover:border-teal-500/50',
            'bg-neutral-800',
          ].join(' ')}
        >
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="text-xs font-semibold text-neutral-300 group-hover:text-white">{initials}</span>
          )}
        </Link>

        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-neutral-300 hover:bg-neutral-900 focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500 min-[1120px]:hidden"
        >
          <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            {menuOpen ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
          </svg>
        </button>
      </div>

      {menuOpen && (
        <div id="mobile-menu" className="border-t border-neutral-800/70 bg-neutral-950 px-4 pb-4 pt-2 min-[1120px]:hidden">
          <nav aria-label="Main" className="flex flex-col gap-1">
            {linkList(true)}
          </nav>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-neutral-800/70 pt-3">
            <OrganisationSwitcher />
            {signOut(false)}
          </div>
        </div>
      )}
    </header>
  );
}
