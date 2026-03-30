import './globals.css';
import type { Metadata } from 'next';
import { Nav } from '@/components/nav';

export const metadata: Metadata = {
  title: 'Talent Analytics',
  description: 'Talent analytics platform foundation'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <div className="mx-auto max-w-7xl px-6 py-8">
          <header className="mb-8">
            <p className="text-sm font-semibold uppercase tracking-wide text-teal-700">Talent Analytics</p>
            <h1 className="mt-2 text-3xl font-bold">Foundation Starter</h1>
            <p className="mt-2 max-w-3xl text-slate-600">
              This starter gives us the base for a people analytics platform built with Next.js,
              PostgreSQL, Redis, Docker, and background workers.
            </p>
          </header>
          <Nav />
          {children}
        </div>
      </body>
    </html>
  );
}
