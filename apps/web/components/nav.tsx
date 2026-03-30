import Link from 'next/link';

const links = [
  { href: '/', label: 'Home' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/data-sources', label: 'Data Sources' },
  { href: '/imports', label: 'Imports' }
];

export function Nav() {
  return (
    <nav className="mb-8 flex flex-wrap gap-3">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium shadow-sm"
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
